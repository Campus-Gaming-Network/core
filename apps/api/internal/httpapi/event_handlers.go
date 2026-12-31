package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/auth"
	eventstore "github.com/Campus-Gaming-Network/core/apps/api/internal/events"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/pagecursor"
	"github.com/jackc/pgx/v5"
)

const privateEventUnlockTTL = 24 * time.Hour

type createEventRequest struct {
	Title           string             `json:"title"`
	Description     string             `json:"description"`
	HostSchoolID    string             `json:"host_school_id"`
	HostTeamID      string             `json:"host_team_id"`
	HostClubID      string             `json:"host_club_id"`
	GameIDs         []string           `json:"game_ids"`
	Visibility      string             `json:"visibility"`
	Format          string             `json:"format"`
	Audience        string             `json:"audience"`
	EventType       string             `json:"event_type"`
	StartsAt        time.Time          `json:"starts_at"`
	EndsAt          time.Time          `json:"ends_at"`
	Timezone        string             `json:"timezone"`
	LocationName    string             `json:"location_name"`
	Address         string             `json:"address"`
	OnlineURL       string             `json:"online_url"`
	PrivatePassword string             `json:"private_password"`
	Capacity        *int               `json:"capacity"`
	Cost            string             `json:"cost"`
	PaymentNote     string             `json:"payment_note"`
	PaymentURL      string             `json:"payment_url"`
	RecurrenceRule  optionalJSONString `json:"recurrence_rule"`
	RecurrenceUntil optionalJSONString `json:"recurrence_until"`
	pickedGames
}

type optionalJSONString struct {
	present bool
	value   string
}

func (value *optionalJSONString) UnmarshalJSON(data []byte) error {
	value.present = true
	return json.Unmarshal(data, &value.value)
}

type unlockPrivateEventRequest struct {
	Password string `json:"password"`
}

type unlockPrivateEventResponse struct {
	Event       eventstore.Event `json:"event"`
	UnlockToken string           `json:"unlock_token"`
	ExpiresAt   time.Time        `json:"expires_at"`
}

type rsvpEventRequest struct {
	Response string `json:"response"`
}

type myEventsResponse struct {
	UpcomingRSVPs        []eventstore.Event `json:"upcoming_rsvps"`
	UpcomingEntries      []eventstore.Event `json:"upcoming_entries"`
	FollowedSchoolEvents []eventstore.Event `json:"followed_school_events"`
	InterestedEvents     []eventstore.Event `json:"interested_events"`
}

func (r *Router) handleMyEvents(w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}
	if r.events == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}

	limit := 5
	if value := req.URL.Query().Get("limit"); value != "" {
		limit, err = strconv.Atoi(value)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_limit")
			return
		}
	}
	if limit < 1 || limit > 25 {
		limit = 5
	}

	upcomingRSVPs, err := r.events.ListUpcomingRSVPs(req.Context(), userID, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "events_unavailable")
		return
	}
	upcomingEntries, err := r.events.ListUpcomingEntries(req.Context(), userID, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "events_unavailable")
		return
	}
	followedSchoolEvents, err := r.events.ListFollowedSchoolEvents(req.Context(), userID, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "events_unavailable")
		return
	}

	interestedEvents, err := r.events.ListInterestedEvents(req.Context(), userID, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "events_unavailable")
		return
	}

	// Each list marks the events the viewer organizes, so organizers keep the
	// meeting link as they do on the event page; everyone else needs a going
	// RSVP.
	for _, list := range [][]eventstore.Event{upcomingRSVPs, upcomingEntries, followedSchoolEvents, interestedEvents} {
		if err := r.events.SetViewerEntryStatuses(req.Context(), userID, list); err != nil {
			writeError(w, http.StatusInternalServerError, "events_unavailable")
			return
		}
		for index := range list {
			list[index].HideOnlineURLUnlessGoing()
		}
	}
	writeJSON(w, http.StatusOK, myEventsResponse{
		UpcomingRSVPs:        upcomingRSVPs,
		UpcomingEntries:      upcomingEntries,
		FollowedSchoolEvents: followedSchoolEvents,
		InterestedEvents:     interestedEvents,
	})
}

// handleCreatedEvents answers GET /me/created-events: a page of the events
// the caller created, past and upcoming, latest start first.
func (r *Router) handleCreatedEvents(w http.ResponseWriter, req *http.Request) {
	r.writeUserEventPage(w, req, eventstore.Repository.ListCreated)
}

// handlePastEvents answers GET /me/past-events: a page of the ended events
// the caller went to, latest start first.
func (r *Router) handlePastEvents(w http.ResponseWriter, req *http.Request) {
	r.writeUserEventPage(w, req, eventstore.Repository.ListAttended)
}

// writeUserEventPage serves one page of the caller's events from list.
// `limit` is 1–50 (default 20) and `after` is the previous page's
// next_cursor.
func (r *Router) writeUserEventPage(w http.ResponseWriter, req *http.Request, list func(eventstore.Repository, context.Context, string, *pagecursor.Cursor, int) (eventstore.EventPage, error)) {
	if r.events == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}
	query := req.URL.Query()
	limit := eventstore.DefaultCreatedLimit
	if query.Has("limit") {
		parsed, err := strconv.Atoi(query.Get("limit"))
		if err != nil || parsed < 1 || parsed > eventstore.MaximumCreatedLimit {
			writeError(w, http.StatusBadRequest, "invalid_limit")
			return
		}
		limit = parsed
	}
	var after *pagecursor.Cursor
	if query.Has("after") {
		cursor, err := pagecursor.Decode(query.Get("after"))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_cursor")
			return
		}
		after = &cursor
	}
	page, err := list(r.events, req.Context(), userID, after, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "events_unavailable")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, page)
}

func (r *Router) handleCreateEvent(w http.ResponseWriter, req *http.Request) {
	if r.events == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}
	if !r.allowAccount("event-create", userID) {
		rateLimitExceeded(w, r)
		return
	}
	key, ok := idempotencyKey(w, req)
	if !ok {
		return
	}

	var request createEventRequest
	if !decodeJSON(w, req, &request) {
		return
	}

	if !r.checkPickedGames(w, userID, request.pickedGames) {
		return
	}
	input := createEventInputFromRequest(request, userID)
	input.IdempotencyKey = key
	if request.RecurrenceUntil.present && strings.TrimSpace(request.RecurrenceUntil.value) != "" {
		parsed, err := recurrenceEndOfDate(
			strings.TrimSpace(request.RecurrenceUntil.value),
			strings.TrimSpace(request.Timezone),
		)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_request")
			return
		}
		input.RecurrenceUntil = parsed
	}
	if err := eventstore.ValidateCreateInput(input); err != nil {
		writeApplicationError(w, err, "event_create_failed")
		return
	}
	// Picked games are imported only once the rest of the request is valid.
	if input.GameIDs, ok = r.resolvePickedGames(w, req, request.GameIDs, request.pickedGames); !ok {
		return
	}

	var privatePasswordHash string
	if input.Visibility == eventstore.VisibilityPrivate {
		privatePasswordHash, err = auth.HashPassword(input.PrivatePassword)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "event_create_failed")
			return
		}
	}

	event, err := r.events.Create(req.Context(), eventstore.CreateParams{
		CreateInput:         input,
		PrivatePasswordHash: privatePasswordHash,
	})
	if err != nil {
		writeApplicationError(w, err, "event_create_failed")
		return
	}
	writeJSON(w, http.StatusCreated, event)
}

func recurrenceEndOfDate(value string, timezone string) (time.Time, error) {
	parsed, err := time.Parse(time.DateOnly, value)
	if err != nil {
		return time.Time{}, err
	}
	location, err := time.LoadLocation(timezone)
	if err != nil {
		return time.Time{}, err
	}
	return time.Date(
		parsed.Year(), parsed.Month(), parsed.Day(),
		23, 59, 59, int(time.Second-time.Nanosecond),
		location,
	), nil
}

func (r *Router) handleUpdateEvent(w http.ResponseWriter, req *http.Request, slug string) {
	if r.events == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}

	var request createEventRequest
	if !decodeJSON(w, req, &request) {
		return
	}
	if request.RecurrenceRule.present || request.RecurrenceUntil.present {
		writeError(w, http.StatusBadRequest, "event_recurrence_immutable")
		return
	}

	if !r.checkPickedGames(w, userID, request.pickedGames) {
		return
	}
	input := updateEventInputFromRequest(request, slug, userID)
	if err := eventstore.ValidateUpdateInput(input); err != nil {
		writeApplicationError(w, err, "event_update_failed")
		return
	}
	if request.pickedGames.pending() {
		// Only an editor's change may import games. Update checks this again
		// inside its transaction.
		access, err := r.events.Access(req.Context(), slug, userID)
		if err == nil && !access.Edit {
			err = eventstore.ErrOrganizerRequired
		}
		if err != nil {
			writeApplicationError(w, err, "event_update_failed")
			return
		}
		var ok bool
		if input.GameIDs, ok = r.resolvePickedGames(w, req, request.GameIDs, request.pickedGames); !ok {
			return
		}
	}

	var privatePasswordHash string
	if input.Visibility == eventstore.VisibilityPrivate && input.PrivatePassword != "" {
		privatePasswordHash, err = auth.HashPassword(input.PrivatePassword)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "event_update_failed")
			return
		}
	}

	event, err := r.events.Update(req.Context(), eventstore.UpdateParams{
		UpdateInput:         input,
		PrivatePasswordHash: privatePasswordHash,
	})
	if err != nil {
		writeApplicationError(w, err, "event_update_failed")
		return
	}
	writeJSON(w, http.StatusOK, event)
}

func (r *Router) handleDeleteEvent(w http.ResponseWriter, req *http.Request, slug string) {
	if r.events == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}
	if err := r.events.Delete(req.Context(), slug, userID); err != nil {
		writeApplicationError(w, err, "event_delete_failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (r *Router) handleUnlockEvent(w http.ResponseWriter, req *http.Request, slug string) {
	if r.events == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	if !r.allowVisitor("event-unlock-event:"+slug, req) || !r.allowTarget("event-unlock-event:"+slug) {
		rateLimitExceeded(w, r)
		return
	}

	var request unlockPrivateEventRequest
	if !decodeJSON(w, req, &request) {
		return
	}

	passwordHash, err := r.events.PrivatePasswordHash(req.Context(), slug)
	if errors.Is(err, eventstore.ErrEventNotFound) {
		writeError(w, http.StatusNotFound, "event_not_found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "event_unlock_failed")
		return
	}
	if !auth.ComparePassword(passwordHash, strings.TrimSpace(request.Password)) {
		writeError(w, http.StatusUnauthorized, "invalid_private_password")
		return
	}

	token, tokenHash, err := auth.NewToken()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "event_unlock_failed")
		return
	}
	expiresAt := time.Now().Add(privateEventUnlockTTL)
	if err := r.events.CreatePrivateUnlock(req.Context(), slug, tokenHash, expiresAt); err != nil {
		writeApplicationError(w, err, "event_unlock_failed")
		return
	}
	event, err := r.events.GetBySlug(req.Context(), slug)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "event_not_found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "event_unlock_failed")
		return
	}
	if err := r.hideOnlineURLUnlessGoing(req, slug, &event); err != nil {
		writeError(w, http.StatusInternalServerError, "event_unlock_failed")
		return
	}

	writeJSON(w, http.StatusOK, unlockPrivateEventResponse{
		Event:       event,
		UnlockToken: token,
		ExpiresAt:   expiresAt,
	})
}

func (r *Router) handleRSVPEvent(w http.ResponseWriter, req *http.Request, slug string) {
	if r.events == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}

	var request rsvpEventRequest
	if !decodeJSON(w, req, &request) {
		return
	}
	event, err := r.events.GetBySlug(req.Context(), slug)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "event_not_found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "event_unavailable")
		return
	}
	if event.IsPrivate() {
		allowed, err := r.canAccessPrivateEvent(req, slug)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "event_unavailable")
			return
		}
		if !allowed {
			writeError(w, http.StatusForbidden, "private_event_locked")
			return
		}
	}

	event, err = r.events.SetRSVP(req.Context(), eventstore.RSVPInput{
		Slug:     slug,
		UserID:   userID,
		Response: request.Response,
	})
	if err != nil {
		writeApplicationError(w, err, "event_rsvp_failed")
		return
	}
	if err := r.hideOnlineURLUnlessGoing(req, slug, &event); err != nil {
		writeError(w, http.StatusInternalServerError, "event_unavailable")
		return
	}
	writeJSON(w, http.StatusOK, event)
}

func (r *Router) handleEventInterest(w http.ResponseWriter, req *http.Request, slug string) {
	if r.events == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}
	event, err := r.events.GetBySlug(req.Context(), slug)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "event_not_found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "event_unavailable")
		return
	}
	if event.IsPrivate() {
		allowed, err := r.canAccessPrivateEvent(req, slug)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "event_unavailable")
			return
		}
		if !allowed {
			writeError(w, http.StatusForbidden, "private_event_locked")
			return
		}
	}

	event, err = r.events.SetInterest(req.Context(), slug, userID, req.Method == http.MethodPost)
	if err != nil {
		writeApplicationError(w, err, "event_interest_failed")
		return
	}
	if err := r.hideOnlineURLUnlessGoing(req, slug, &event); err != nil {
		writeError(w, http.StatusInternalServerError, "event_unavailable")
		return
	}
	writeJSON(w, http.StatusOK, event)
}

func createEventInputFromRequest(request createEventRequest, userID string) eventstore.CreateInput {
	return eventstore.CreateInput{
		Title:           request.Title,
		Description:     request.Description,
		CreatorUserID:   userID,
		HostSchoolID:    request.HostSchoolID,
		HostTeamID:      request.HostTeamID,
		HostClubID:      request.HostClubID,
		GameIDs:         request.GameIDs,
		Visibility:      request.Visibility,
		Format:          request.Format,
		Audience:        request.Audience,
		EventType:       request.EventType,
		StartsAt:        request.StartsAt,
		EndsAt:          request.EndsAt,
		Timezone:        request.Timezone,
		LocationName:    request.LocationName,
		Address:         request.Address,
		OnlineURL:       request.OnlineURL,
		PrivatePassword: request.PrivatePassword,
		Capacity:        request.Capacity,
		Cost:            request.Cost,
		PaymentNote:     request.PaymentNote,
		PaymentURL:      request.PaymentURL,
		RecurrenceRule:  strings.TrimSpace(request.RecurrenceRule.value),
	}
}

func updateEventInputFromRequest(request createEventRequest, slug string, userID string) eventstore.UpdateInput {
	return eventstore.UpdateInput{
		Slug:            slug,
		EditorUserID:    userID,
		Title:           request.Title,
		Description:     request.Description,
		HostSchoolID:    request.HostSchoolID,
		HostTeamID:      request.HostTeamID,
		HostClubID:      request.HostClubID,
		GameIDs:         request.GameIDs,
		Visibility:      request.Visibility,
		Format:          request.Format,
		Audience:        request.Audience,
		EventType:       request.EventType,
		StartsAt:        request.StartsAt,
		EndsAt:          request.EndsAt,
		Timezone:        request.Timezone,
		LocationName:    request.LocationName,
		Address:         request.Address,
		OnlineURL:       request.OnlineURL,
		PrivatePassword: request.PrivatePassword,
		Capacity:        request.Capacity,
		Cost:            request.Cost,
		PaymentNote:     request.PaymentNote,
		PaymentURL:      request.PaymentURL,
	}
}

// hideOnlineURLUnlessGoing removes the meeting link from an event a handler
// is about to return unless the requester RSVP'd yes or organizes it. It reads
// only what it needs and leaves the event's viewer fields as the handler set
// them.
func (r *Router) hideOnlineURLUnlessGoing(req *http.Request, slug string, event *eventstore.Event) error {
	if event.OnlineURL == "" {
		return nil
	}
	userID, ok := auth.UserID(req.Context())
	if !ok || !looksLikeUUID(userID) {
		event.OnlineURL = ""
		return nil
	}
	going := event.ViewerRSVP != nil && *event.ViewerRSVP == eventstore.RSVPYes
	if !going && event.ViewerRSVP == nil {
		response, err := r.events.GetRSVP(req.Context(), slug, userID)
		if err != nil {
			return err
		}
		going = response == eventstore.RSVPYes
	}
	if going {
		return nil
	}
	access, err := r.events.Access(req.Context(), slug, userID)
	if err != nil {
		return err
	}
	if !access.Edit {
		event.OnlineURL = ""
	}
	return nil
}

// handleEventActivity answers GET /events/{slug}/activity with a page of the
// event's activity log. It follows the event page's access rules, and an
// editor of the event sees every entry while anyone else sees the public
// ones.
func (r *Router) handleEventActivity(w http.ResponseWriter, req *http.Request, slug string) {
	if r.events == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	query := req.URL.Query()
	limit := eventstore.DefaultActivityLimit
	if query.Has("limit") {
		parsed, err := strconv.Atoi(query.Get("limit"))
		if err != nil || parsed < 1 || parsed > eventstore.MaximumActivityLimit {
			writeError(w, http.StatusBadRequest, "invalid_limit")
			return
		}
		limit = parsed
	}
	var after *pagecursor.Cursor
	if query.Has("after") {
		cursor, err := pagecursor.Decode(query.Get("after"))
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_cursor")
			return
		}
		after = &cursor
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
	// A locked private event's log is not found, like the event behind it.
	if event.IsPrivate() {
		allowed := false
		if event.CancelledAt == nil {
			allowed, err = r.canAccessPrivateEvent(req, slug)
			if err != nil {
				writeError(w, http.StatusInternalServerError, "event_unavailable")
				return
			}
		}
		if !allowed {
			writeError(w, http.StatusNotFound, "event_not_found")
			return
		}
	}
	editor := false
	if userID, ok := auth.UserID(req.Context()); ok && looksLikeUUID(userID) {
		access, err := r.events.Access(req.Context(), slug, userID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "event_unavailable")
			return
		}
		editor = access.Edit
	}
	page, err := r.events.Activity(req.Context(), event.ID, editor, after, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "event_activity_unavailable")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	writeJSON(w, http.StatusOK, page)
}
