package httpapi

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/auth"
	eventstore "github.com/Campus-Gaming-Network/core/apps/api/internal/events"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/pagecursor"
	"github.com/jackc/pgx/v5"
)

func (r *Router) handleEvents(w http.ResponseWriter, req *http.Request) {
	if req.URL.Path != "/events" {
		http.NotFound(w, req)
		return
	}
	if req.Method == http.MethodPost {
		r.handleCreateEvent(w, req)
		return
	}
	if req.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet+", "+http.MethodPost)
		return
	}
	if r.events == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}

	limit, err := parseListLimit(req.URL.Query())
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_limit")
		return
	}
	// An unknown order is the default. The default's cursors carry no order,
	// so links made before sorting keep working.
	sort := eventstore.SortSoonest
	cursorOrder := ""
	if req.URL.Query().Get("sort") == eventstore.SortRecent {
		sort, cursorOrder = eventstore.SortRecent, eventstore.SortRecent
	}
	after, before, err := parseCursorPair(req.URL.Query(), func(value string) (pagecursor.Cursor, error) {
		return pagecursor.DecodeSorted(value, cursorOrder)
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_cursor")
		return
	}
	startsAfter, startsBefore, err := parseStartRange(req.URL.Query())
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_time_range")
		return
	}
	fromDate, toDate, err := parseDateRange(req.URL.Query())
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_date_range")
		return
	}
	query := strings.TrimSpace(req.URL.Query().Get("q"))
	if utf8.RuneCountInString(query) > maxEventQueryLength {
		writeError(w, http.StatusBadRequest, "invalid_query")
		return
	}
	// Followed schools depend on the viewer, so that list needs a session and
	// must not be cached for anyone else.
	followerID := ""
	if req.URL.Query().Get("followed") == "1" {
		userID, signedIn := auth.UserID(req.Context())
		if !signedIn {
			writeError(w, http.StatusUnauthorized, "authentication_required")
			return
		}
		followerID = userID
		w.Header().Set("Cache-Control", "private, no-store")
	}
	params := eventstore.ListParams{
		Sort:         sort,
		FollowerID:   followerID,
		GameSlug:     req.URL.Query().Get("game"),
		SchoolSlug:   req.URL.Query().Get("school"),
		TeamSlug:     req.URL.Query().Get("team"),
		ClubSlug:     req.URL.Query().Get("club"),
		State:        req.URL.Query().Get("state"),
		Query:        query,
		FromDate:     fromDate,
		ToDate:       toDate,
		Format:       req.URL.Query().Get("format"),
		Audience:     req.URL.Query().Get("audience"),
		EventType:    req.URL.Query().Get("type"),
		Cost:         req.URL.Query().Get("cost"),
		HideRepeats:  req.URL.Query().Get("repeats") == "hide",
		StartsAfter:  startsAfter,
		StartsBefore: startsBefore,
		Limit:        limit + 1,
		After:        after,
		Before:       before,
	}
	params = eventstore.NormalizeListParams(params)
	result, err := r.events.ListPublic(req.Context(), params)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "events_unavailable")
		return
	}
	count, countCapped, err := r.events.CountPublic(req.Context(), params)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "events_unavailable")
		return
	}
	page := makePage(result, limit, after != nil, before != nil, func(event eventstore.Event) string {
		if sort == eventstore.SortRecent {
			return pagecursor.EncodeSorted(cursorOrder, event.CreatedAt, event.ID)
		}
		return pagecursor.Encode(event.StartsAt, event.ID)
	})
	// Only a signed-in caller's list carries their own tournament entries, so
	// it must not be cached for anyone else.
	if userID, signedIn := auth.UserID(req.Context()); signedIn {
		w.Header().Set("Cache-Control", "private, no-store")
		if err := r.events.SetViewerEntryStatuses(req.Context(), userID, page.Items); err != nil {
			writeError(w, http.StatusInternalServerError, "events_unavailable")
			return
		}
	}
	// A public list does not read RSVPs, so it never carries a meeting link.
	for index := range page.Items {
		page.Items[index].HideOnlineURLUnlessGoing()
	}

	payload := map[string]any{
		"events":       page.Items,
		"sort":         sort,
		"count":        count,
		"count_capped": countCapped,
		"limit":        limit,
		"has_more":     page.HasMore,
		"has_previous": page.HasPrevious,
	}
	if page.NextCursor != "" {
		payload["next_cursor"] = page.NextCursor
	}
	if page.PreviousCursor != "" {
		payload["previous_cursor"] = page.PreviousCursor
	}
	writeJSON(w, http.StatusOK, payload)
}

const maxEventQueryLength = 100

// parseDateRange reads the optional from and to calendar dates (YYYY-MM-DD,
// inclusive) of an event list. It is an error when either is malformed or
// from is after to.
func parseDateRange(values url.Values) (string, string, error) {
	from, to := values.Get("from"), values.Get("to")
	// Go reads year 0000, which PostgreSQL has no date for.
	if strings.HasPrefix(from, "0000-") || strings.HasPrefix(to, "0000-") {
		return "", "", errors.New("year must be 1 or later")
	}
	var fromDate, toDate time.Time
	var err error
	if from != "" {
		if fromDate, err = time.Parse(time.DateOnly, from); err != nil {
			return "", "", fmt.Errorf("parse from: %w", err)
		}
	}
	if to != "" {
		if toDate, err = time.Parse(time.DateOnly, to); err != nil {
			return "", "", fmt.Errorf("parse to: %w", err)
		}
	}
	if from != "" && to != "" && fromDate.After(toDate) {
		return "", "", errors.New("from must not be after to")
	}
	return from, to, nil
}

// parseStartRange reads the optional starts_after and starts_before RFC 3339
// times of an event list. It is an error when both are set and starts_after is
// not earlier than starts_before, which would select nothing.
func parseStartRange(values url.Values) (*time.Time, *time.Time, error) {
	parse := func(name string) (*time.Time, error) {
		value := values.Get(name)
		if value == "" {
			return nil, nil
		}
		parsed, err := time.Parse(time.RFC3339, value)
		if err != nil {
			return nil, fmt.Errorf("parse %s: %w", name, err)
		}
		return &parsed, nil
	}
	after, err := parse("starts_after")
	if err != nil {
		return nil, nil, err
	}
	before, err := parse("starts_before")
	if err != nil {
		return nil, nil, err
	}
	if after != nil && before != nil && !after.Before(*before) {
		return nil, nil, errors.New("starts_after must be before starts_before")
	}
	return after, before, nil
}

// registerEventRoutes registers /events/{slug} and its sub-resources. Every
// route answers 503 while the event store is not wired. Paths that match no
// route reach handleEventFallback.
func (r *Router) registerEventRoutes() {
	r.mux.HandleFunc("/events/", r.handleEventFallback)
	r.mux.HandleFunc("/events/{slug}", r.eventRoute(nil, false, r.handleEvent))
	r.mux.HandleFunc("/events/{slug}/unlock", r.eventRoute([]string{http.MethodPost}, false, r.handleUnlockEvent))
	r.mux.HandleFunc("/events/{slug}/rsvp", r.eventRoute([]string{http.MethodPost}, false, r.handleRSVPEvent))
	r.mux.HandleFunc("/events/{slug}/interest", r.eventRoute([]string{http.MethodPost, http.MethodDelete}, false, r.handleEventInterest))
	r.mux.HandleFunc("/events/{slug}/report", r.eventRoute([]string{http.MethodPost}, false, r.handleReportEvent))
	r.mux.HandleFunc("/events/{slug}/organizer-invites", r.eventRoute([]string{http.MethodGet, http.MethodPost}, true, r.handleOrganizerInvites))
	r.mux.HandleFunc("/events/{slug}/organizer-invites/{id}", r.eventRoute([]string{http.MethodDelete}, true, func(w http.ResponseWriter, req *http.Request, slug string) {
		r.handleRevokeOrganizerInvite(w, req, slug, req.PathValue("id"))
	}))
	r.mux.HandleFunc("/events/{slug}/organizers/{id}", r.eventRoute([]string{http.MethodDelete}, true, func(w http.ResponseWriter, req *http.Request, slug string) {
		r.handleRemoveOrganizer(w, req, slug, req.PathValue("id"))
	}))
	r.mux.HandleFunc("/events/{slug}/organizers/{id}/creator", r.eventRoute([]string{http.MethodPost}, true, func(w http.ResponseWriter, req *http.Request, slug string) {
		r.handleTransferEventCreator(w, req, slug, req.PathValue("id"))
	}))
	r.mux.HandleFunc("/events/{slug}/tournament", r.eventRoute([]string{http.MethodPut, http.MethodDelete}, true, r.handleTournament))
	r.mux.HandleFunc("/events/{slug}/tournament/status", r.eventRoute([]string{http.MethodPost}, true, r.handleTournamentStatus))
	r.mux.HandleFunc("/events/{slug}/tournament/entries", r.eventRoute([]string{http.MethodGet, http.MethodPost}, true, r.handleTournamentEntries))
	r.mux.HandleFunc("/events/{slug}/tournament/entries/{id}", r.eventRoute([]string{http.MethodPatch, http.MethodDelete}, true, r.handleTournamentEntry))
	r.mux.HandleFunc("/events/{slug}/tournament/entries/{id}/approve", r.eventRoute([]string{http.MethodPost}, true, r.handleTournamentDecision(true)))
	r.mux.HandleFunc("/events/{slug}/tournament/entries/{id}/decline", r.eventRoute([]string{http.MethodPost}, true, r.handleTournamentDecision(false)))
	r.mux.HandleFunc("/events/{slug}/tournament/seeds", r.eventRoute([]string{http.MethodPut}, true, r.handleTournamentSeeds))
	r.mux.HandleFunc("/events/{slug}/tournament/bracket", r.eventRoute([]string{http.MethodPost}, true, r.handleTournamentBracket))
	r.mux.HandleFunc("/events/{slug}/tournament/matches", r.eventRoute([]string{http.MethodGet}, true, r.handleTournamentMatches))
	r.mux.HandleFunc("/events/{slug}/tournament/matches/{id}/result", r.eventRoute([]string{http.MethodPost}, true, r.handleTournamentResult))
	r.mux.HandleFunc("/events/{slug}/tournament/matches/{id}/schedule", r.eventRoute([]string{http.MethodPut}, true, r.handleTournamentSchedule))
	r.mux.HandleFunc("/events/{slug}/tournament/my-teams", r.eventRoute([]string{http.MethodGet}, true, r.handleTournamentTeams))
	r.mux.HandleFunc("/events/{slug}/activity", r.eventRoute([]string{http.MethodGet}, true, r.handleEventActivity))
	r.mux.HandleFunc("/events/{slug}/attendees", r.eventRoute(nil, true, r.handleEventAttendees))
}

// eventRoute adapts a handler that takes the event slug. It answers 503 while
// the event store is not wired, decodes the {slug} path value, and answers 405
// with an Allow header when methods is set and the request uses another
// method. The method check runs before the slug check unless slugFirst is set.
func (r *Router) eventRoute(methods []string, slugFirst bool, handler func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		if r.events == nil {
			writeError(w, http.StatusServiceUnavailable, "database_unavailable")
			return
		}
		methodAllowed := len(methods) == 0 || slices.Contains(methods, req.Method)
		if !slugFirst && !methodAllowed {
			methodNotAllowed(w, strings.Join(methods, ", "))
			return
		}
		slug, ok := pathSlug(w, req.PathValue("slug"), "invalid_event_slug")
		if !ok {
			return
		}
		if !methodAllowed {
			methodNotAllowed(w, strings.Join(methods, ", "))
			return
		}
		handler(w, req, slug)
	}
}

// handleEventFallback answers every /events/ path that matches no route. A
// trailing slash is ignored, so /events/{slug}/rsvp/ serves the same as
// /events/{slug}/rsvp; anything else is a 404.
func (r *Router) handleEventFallback(w http.ResponseWriter, req *http.Request) {
	if r.events == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	trimmed := strings.TrimSuffix(req.URL.Path, "/")
	if trimmed == req.URL.Path || trimmed == "/events" {
		http.NotFound(w, req)
		return
	}
	retry := req.Clone(req.Context())
	retry.URL.Path, retry.URL.RawPath = trimmed, ""
	r.mux.ServeHTTP(w, retry)
}

func (r *Router) handleEvent(w http.ResponseWriter, req *http.Request, slug string) {
	if req.Method == http.MethodPatch {
		r.handleUpdateEvent(w, req, slug)
		return
	}
	if req.Method == http.MethodDelete {
		r.handleDeleteEvent(w, req, slug)
		return
	}
	if req.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet+", "+http.MethodPatch+", "+http.MethodDelete)
		return
	}
	event, err := r.events.GetPageBySlug(req.Context(), slug)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "event_not_found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "event_unavailable")
		return
	}
	// A cancelled event's page stays up for a while, but not a private one:
	// its organizers and unlocks ended with it, so no one could be let in.
	if event.CancelledAt != nil && event.IsPrivate() {
		writeError(w, http.StatusNotFound, "event_not_found")
		return
	}
	if event.IsPrivate() {
		allowed, err := r.canAccessPrivateEvent(req, slug)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "event_unavailable")
			return
		}
		if allowed {
			if err := r.decorateEventForViewer(req, slug, &event); err != nil {
				writeError(w, http.StatusInternalServerError, "event_unavailable")
				return
			}
			event.HideOnlineURLUnlessGoing()
			event.HideDraftTournament()
			writeJSON(w, http.StatusOK, event)
			return
		}
		writeJSON(w, http.StatusOK, event.Locked())
		return
	}
	if err := r.decorateEventForViewer(req, slug, &event); err != nil {
		writeError(w, http.StatusInternalServerError, "event_unavailable")
		return
	}
	event.HideOnlineURLUnlessGoing()
	event.HideDraftTournament()
	writeJSON(w, http.StatusOK, event)
}

func (r *Router) canAccessPrivateEvent(req *http.Request, slug string) (bool, error) {
	if userID, ok := auth.UserID(req.Context()); ok && looksLikeUUID(userID) {
		access, err := r.events.Access(req.Context(), slug, userID)
		if err != nil {
			return false, err
		}
		if access.Edit {
			return true, nil
		}
	}
	if token := strings.TrimSpace(req.Header.Get("X-CGN-Event-Unlock")); token != "" {
		return r.events.IsPrivateUnlockValid(req.Context(), slug, auth.HashToken(token))
	}
	return false, nil
}

func (r *Router) decorateEventForViewer(req *http.Request, slug string, event *eventstore.Event) error {
	userID, ok := auth.UserID(req.Context())
	if !ok || !looksLikeUUID(userID) {
		return nil
	}
	response, err := r.events.GetRSVP(req.Context(), slug, userID)
	if err != nil {
		return err
	}
	if response != "" {
		event.ViewerRSVP = &response
	}
	interested, err := r.events.IsInterested(req.Context(), slug, userID)
	if err != nil {
		return err
	}
	event.ViewerInterested = interested
	access, err := r.events.Access(req.Context(), slug, userID)
	if err != nil {
		return err
	}
	event.ViewerCanEdit = access.Edit
	event.ViewerCanCancel = access.Cancel
	for _, candidate := range event.Organizers {
		if candidate.Role == "creator" && candidate.ID == userID {
			event.ViewerIsCreator = true
		}
	}
	if event.Tournament != nil && r.tournaments != nil {
		entry, err := r.tournaments.ViewerEntry(req.Context(), slug, userID)
		if err != nil {
			return err
		}
		event.Tournament.ViewerEntry = entry
	}
	return nil
}
