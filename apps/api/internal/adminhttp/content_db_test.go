package adminhttp

import (
	"encoding/json"
	"errors"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminaudit"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/events"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/notifications"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/safety"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/sitemap"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/teams"
	"github.com/jackc/pgx/v5"
)

// contentFixture is a public tournament hosted by a team that also entered
// it, with a co-organizer, an RSVP, an interested person, and a notice about
// each. The target user made both.
type contentFixture struct {
	catalogFixture
	coOrganizer string
	fan         string
	gameID      string
	event       events.Event
	team        teams.Team
}

func (f catalogFixture) newEvent(t *testing.T, input events.CreateInput) events.Event {
	t.Helper()
	input.CreatorUserID, input.HostSchoolID = catalogTargetID, catalogSchoolID
	input.Format, input.Audience, input.Timezone = events.FormatOnline, events.AudienceOpen, "UTC"
	if input.EventType == "" {
		input.EventType = events.EventTypeGameNight
	}
	if input.Visibility == "" {
		input.Visibility = events.VisibilityPublic
	}
	input.EndsAt = input.StartsAt.Add(2 * time.Hour)
	params := events.CreateParams{CreateInput: input}
	if input.Visibility == events.VisibilityPrivate {
		params.PrivatePassword = "test-event-value"
		params.PrivatePasswordHash = "event-password-must-not-leak"
	}
	event, err := f.eventStore.Create(t.Context(), params)
	if err != nil {
		t.Fatal(err)
	}
	return event
}

func (f catalogFixture) newTeam(t *testing.T, name string) teams.Team {
	t.Helper()
	var gameID string
	if err := f.pool.QueryRow(t.Context(), `INSERT INTO games (name, slug) VALUES ($1, md5($1)) RETURNING id::text`, name+" Game").Scan(&gameID); err != nil {
		t.Fatal(err)
	}
	team, err := f.teamStore.Create(t.Context(), teams.CreateParams{
		CreateInput:  teams.CreateInput{Name: name, OwnerUserID: catalogTargetID, SchoolID: catalogSchoolID, GameIDs: []string{gameID}, Password: "test-join-value"},
		PasswordHash: "team-password-must-not-leak",
	})
	if err != nil {
		t.Fatal(err)
	}
	return team
}

func farFuture() time.Time { return time.Date(2040, time.March, 1, 18, 0, 0, 0, time.UTC) }

func (f catalogFixture) getEvent(t *testing.T, id string) events.AdminEvent {
	t.Helper()
	return decodeCatalog[events.AdminEvent](t, f.request(t, "GET", "/admin/v1/events/"+id, nil, http.StatusOK))
}

func (f catalogFixture) hideEvent(t *testing.T, id string, laterDates bool) events.AdminEvent {
	t.Helper()
	return decodeCatalog[events.AdminEvent](t, f.request(t, "POST", "/admin/v1/events/"+id+"/hide", events.AdminHide{
		HideCommand: adminmutation.HideCommand{Command: f.versioned(f.getEvent(t, id).UpdatedAt), Category: "offensive"}, LaterDates: laterDates,
	}, http.StatusOK))
}

func (f contentFixture) getTeam(t *testing.T) teams.AdminTeam {
	t.Helper()
	return decodeCatalog[teams.AdminTeam](t, f.request(t, "GET", "/admin/v1/teams/"+f.team.ID, nil, http.StatusOK))
}

func newContentFixture(t *testing.T) contentFixture {
	t.Helper()
	f := contentFixture{catalogFixture: newCatalogFixture(t)}
	ctx := t.Context()
	f.coOrganizer = dbtest.InsertUser(t, f.pool, catalogSchoolID, "co@example.edu", "Co Organizer", dbtest.VerifiedEmail())
	f.fan = dbtest.InsertUser(t, f.pool, catalogSchoolID, "fan@example.edu", "Fan", dbtest.VerifiedEmail())
	f.gameID = f.insertGame(t, "Content Game", "content-game").ID
	f.team = f.newTeam(t, "Rude Team")
	if _, err := f.teamStore.Join(ctx, f.team.Slug, f.fan); err != nil {
		t.Fatal(err)
	}
	f.event = f.newEvent(t, events.CreateInput{
		Title: "Rude Cup", GameIDs: []string{f.gameID}, EventType: events.EventTypeTournament,
		StartsAt: farFuture(), HostTeamID: f.team.ID,
	})
	if _, err := f.pool.Exec(ctx, `
		WITH organizer AS (INSERT INTO event_organizers (event_id, user_id, role) VALUES ($1::uuid, $2::uuid, 'organizer')),
		     rsvp AS (INSERT INTO event_rsvps (event_id, user_id, response) VALUES ($1::uuid, $3::uuid, 'yes')),
		     interest AS (INSERT INTO event_interests (event_id, user_id) VALUES ($1::uuid, $3::uuid)),
		     notices AS (INSERT INTO notifications (user_id, type, title, body, entity_type, entity_id)
		                 VALUES ($3::uuid, 'event.changed', 'Changed', 'Changed', 'event', $1::uuid), ($3::uuid, 'team.member_joined', 'Joined', 'Joined', 'team', $4::uuid)),
		     tournament AS (INSERT INTO tournaments (event_id, game_id, entry_type, team_size, format, status)
		                    VALUES ($1::uuid, $5::uuid, 'team', 2, 'single_elimination', 'registration_open') RETURNING id),
		     entry AS (INSERT INTO tournament_entries (tournament_id, team_id, registered_by_user_id)
		               SELECT id, $4::uuid, $6::uuid FROM tournament RETURNING id, tournament_id)
		INSERT INTO tournament_entry_players (entry_id, tournament_id, user_id) SELECT id, tournament_id, $3::uuid FROM entry
	`, f.event.ID, f.coOrganizer, f.fan, f.team.ID, f.gameID, catalogTargetID); err != nil {
		t.Fatal(err)
	}
	return f
}

// publicView is everything the public site shows about the event and team, by
// where it shows it. An empty value means that place shows nothing.
func (f contentFixture) publicView(t *testing.T) map[string]string {
	t.Helper()
	ctx := t.Context()
	view := map[string]string{}
	show := func(place string, value any, err error) {
		t.Helper()
		if errors.Is(err, pgx.ErrNoRows) || errors.Is(err, events.ErrTournamentNotFound) || errors.Is(err, events.ErrEventNotFound) ||
			errors.Is(err, teams.ErrTeamNotFound) || errors.Is(err, safety.ErrReportTargetNotFound) {
			view[place] = ""
			return
		}
		if err != nil {
			t.Fatalf("%s: %v", place, err)
		}
		encoded, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		view[place] = string(encoded)
	}
	titles := func(list []events.Event, err error) ([]string, error) {
		result := []string{}
		for _, event := range list {
			result = append(result, event.Title)
		}
		return result, err
	}
	names := func(list []teams.Team, err error) ([]string, error) {
		result := []string{}
		for _, team := range list {
			result = append(result, team.Name)
		}
		return result, err
	}

	page, err := f.eventStore.GetPageBySlug(ctx, f.event.Slug)
	organizers := []string{}
	for _, organizer := range page.Organizers {
		organizers = append(organizers, organizer.Name)
	}
	show("event page", []any{page.Title, organizers, page.RSVPYesCount, page.InterestCount, page.Tournament != nil}, err)
	show("event page host", page.HostTeam, err)
	list, err := titles(f.eventStore.ListPublic(ctx, events.ListParams{Limit: 10}))
	show("event list", list, err)
	list, err = titles(f.eventStore.ListPublic(ctx, events.ListParams{Limit: 10, TeamSlug: f.team.Slug}))
	show("team's events", list, err)
	count, _, err := f.eventStore.CountPublic(ctx, events.ListParams{})
	show("event count", count, err)
	list, err = titles(f.eventStore.ListUpcomingRSVPs(ctx, f.fan, 10))
	show("fan's RSVPs", list, err)
	list, err = titles(f.eventStore.ListInterestedEvents(ctx, f.fan, 10))
	show("fan's interested events", list, err)
	created, err := f.eventStore.ListCreated(ctx, catalogTargetID, nil, 10)
	list, err = titles(created.Events, err)
	show("creator's events", list, err)
	entries, _, err := f.eventStore.ListEntries(ctx, f.event.Slug, "")
	entrants := []any{}
	for _, entry := range entries {
		entrants = append(entrants, map[string]any{"team": entry.Team, "removed": entry.TeamRemoved})
	}
	show("entrants", entrants, err)
	access, err := f.eventStore.Access(ctx, f.event.Slug, f.coOrganizer)
	show("co-organizer can edit", access.Edit, err)

	team, err := f.teamStore.GetBySlug(ctx, f.team.Slug)
	show("team page", []any{team.Name, team.MemberCount}, err)
	list, err = names(f.teamStore.ListPublic(ctx, teams.ListParams{Limit: 10}))
	show("team list", list, err)
	list, err = names(f.teamStore.ListForUser(ctx, f.fan, 10))
	show("fan's teams", list, err)
	role, err := f.teamStore.MembershipRole(ctx, f.team.Slug, f.fan)
	show("fan's team role", role, err)

	mapped, err := sitemap.NewPostgresRepository(f.pool).Entries(ctx)
	show("sitemap", []int{len(mapped.Events), len(mapped.Teams)}, err)
	stats, err := f.school.Stats(ctx, []string{"fixture-school"}, farFuture().Add(-time.Hour))
	show("school counts", []int{stats[0].UpcomingEvents, stats[0].Teams}, err)
	popular, err := f.game.Popular(ctx, "", farFuture().Add(-time.Hour))
	show("popular games", len(popular), err)
	inbox, err := notifications.NewPostgresRepository(f.pool).List(ctx, f.fan, nil, 10)
	links := map[string]string{}
	for _, notice := range inbox.Notifications {
		if notice.Type == notifications.TypeEventChanged || notice.Type == notifications.TypeTeamMemberJoined {
			links[notice.Type] = notice.EventSlug + notice.TeamSlug
		}
	}
	show("notice links", links, err)
	return view
}

// differs lists the places where two views disagree.
func differs(before, after map[string]string) map[string]string {
	result := map[string]string{}
	for place, value := range after {
		if before[place] != value {
			result[place] = value
		}
	}
	return result
}

func TestHidingAnEventTakesItOffEveryPublicReadAndRestoringBringsItBack(t *testing.T) {
	t.Parallel()
	f := newContentFixture(t)
	before := f.publicView(t)

	hidden := f.hideEvent(t, f.event.ID, false)
	if hidden.HiddenAt == nil || hidden.HiddenCategory == nil || *hidden.HiddenCategory != "offensive" || hidden.CancelledAt != nil {
		t.Fatalf("hidden = %+v, want hidden as offensive and not cancelled", hidden.AdminEventSummary)
	}
	want := map[string]string{
		"event page": "", "event page host": "", "event list": "[]", "team's events": "[]", "event count": "0",
		"fan's RSVPs": "[]", "fan's interested events": "[]", "creator's events": "[]", "entrants": "",
		"co-organizer can edit": "false", "sitemap": "[0,1]", "school counts": "[0,1]", "popular games": "0",
		"notice links": `{"event.changed":"","team.member_joined":"` + f.team.Slug + `"}`,
	}
	if got := differs(before, f.publicView(t)); !reflect.DeepEqual(got, want) {
		t.Fatalf("after hiding = %v\nwant %v", got, want)
	}
	ctx := t.Context()
	if _, err := f.eventStore.SetRSVP(ctx, events.RSVPInput{Slug: f.event.Slug, UserID: f.fan, Response: events.RSVPNo}); !errors.Is(err, events.ErrEventNotFound) {
		t.Fatalf("RSVP to a hidden event = %v", err)
	}
	if err := f.eventStore.Delete(ctx, f.event.Slug, catalogTargetID); !errors.Is(err, events.ErrEventNotFound) {
		t.Fatalf("cancelling a hidden event = %v", err)
	}

	restored := decodeCatalog[events.AdminEvent](t, f.request(t, "POST", "/admin/v1/events/"+f.event.ID+"/unhide",
		events.AdminUnhide{Command: f.versioned(hidden.UpdatedAt)}, http.StatusOK))
	if restored.HiddenAt != nil || restored.HiddenCategory != nil {
		t.Fatalf("restored = %+v, want no hidden state", restored.AdminEventSummary)
	}
	if got := differs(before, f.publicView(t)); len(got) != 0 {
		t.Fatalf("after restoring, these differ from before hiding: %v", got)
	}
}

func TestHidingATeamTakesItOffEveryPublicReadAndRestoringBringsItBack(t *testing.T) {
	t.Parallel()
	f := newContentFixture(t)
	before := f.publicView(t)

	hidden := decodeCatalog[teams.AdminTeam](t, f.request(t, "POST", "/admin/v1/teams/"+f.team.ID+"/hide", adminmutation.HideCommand{
		Command: f.versioned(f.getTeam(t).UpdatedAt), Category: "harassment",
	}, http.StatusOK))
	if hidden.HiddenAt == nil || hidden.DeletedAt != nil || len(hidden.Members) != 2 {
		t.Fatalf("hidden = %+v, want hidden, not deleted, with both members", hidden)
	}
	want := map[string]string{
		"event page host": "null", "team's events": "[]", "entrants": `[{"removed":true,"team":null}]`,
		"team page": "", "team list": "[]", "fan's teams": "[]", "fan's team role": `""`,
		"sitemap": "[1,0]", "school counts": "[1,0]",
		"notice links": `{"event.changed":"` + f.event.Slug + `","team.member_joined":""}`,
	}
	if got := differs(before, f.publicView(t)); !reflect.DeepEqual(got, want) {
		t.Fatalf("after hiding = %v\nwant %v", got, want)
	}
	viewer, err := f.eventStore.ViewerEntry(t.Context(), f.event.Slug, f.fan)
	if err != nil || viewer == nil || viewer.Team != nil || !viewer.TeamRemoved {
		t.Fatalf("fan's entry = %+v, %v; want a removed team without its name", viewer, err)
	}

	f.request(t, "POST", "/admin/v1/teams/"+f.team.ID+"/hide", adminmutation.HideCommand{Command: f.versioned(hidden.UpdatedAt), Category: "spam"}, http.StatusConflict)
	f.request(t, "POST", "/admin/v1/teams/"+f.team.ID+"/unhide", f.versioned(hidden.UpdatedAt), http.StatusOK)
	if got := differs(before, f.publicView(t)); len(got) != 0 {
		t.Fatalf("after restoring, these differ from before hiding: %v", got)
	}
}

func TestHidingACancelledEventEndsItsPageAndRestoringLeavesItCancelled(t *testing.T) {
	t.Parallel()
	f := newCatalogFixture(t)
	ctx := t.Context()
	event := f.newEvent(t, events.CreateInput{Title: "Cancelled Night", StartsAt: farFuture()})
	if err := f.eventStore.Delete(ctx, event.Slug, catalogTargetID); err != nil {
		t.Fatal(err)
	}
	f.request(t, "POST", "/admin/v1/events/"+event.ID+"/unhide", events.AdminUnhide{Command: f.versioned(f.getEvent(t, event.ID).UpdatedAt)}, http.StatusConflict)

	hidden := f.hideEvent(t, event.ID, false)
	if _, err := f.eventStore.GetPageBySlug(ctx, event.Slug); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("page of a hidden cancelled event = %v, want not found", err)
	}
	restored := decodeCatalog[events.AdminEvent](t, f.request(t, "POST", "/admin/v1/events/"+event.ID+"/unhide",
		events.AdminUnhide{Command: f.versioned(hidden.UpdatedAt)}, http.StatusOK))
	page, err := f.eventStore.GetPageBySlug(ctx, event.Slug)
	if err != nil || page.CancelledAt == nil || restored.CancelledAt == nil {
		t.Fatalf("restored page cancelled at %v, record cancelled at %v, %v; want both cancelled", page.CancelledAt, restored.CancelledAt, err)
	}
}

func TestHidingLaterDatesOfASeriesAndRestoringOnlyThoseHiddenTogether(t *testing.T) {
	t.Parallel()
	f := newCatalogFixture(t)
	f.newEvent(t, events.CreateInput{
		Title: "Weekly", StartsAt: farFuture(), RecurrenceRule: events.RecurrenceWeekly, RecurrenceUntil: farFuture().AddDate(0, 0, 21),
	})
	rows, err := f.pool.Query(t.Context(), `SELECT id::text FROM events ORDER BY starts_at`)
	if err != nil {
		t.Fatal(err)
	}
	dates, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil || len(dates) != 4 {
		t.Fatalf("series dates = %v, %v; want four", dates, err)
	}
	shown := func() []bool {
		t.Helper()
		result := []bool{}
		for _, id := range dates {
			result = append(result, f.getEvent(t, id).HiddenAt == nil)
		}
		return result
	}

	f.hideEvent(t, dates[3], false)
	if later := f.getEvent(t, dates[1]).LaterDates; later != 1 {
		t.Fatalf("later dates to hide = %d, want the one still shown", later)
	}
	hidden := f.hideEvent(t, dates[1], true)
	if got := shown(); !reflect.DeepEqual(got, []bool{true, false, false, false}) || hidden.LaterDates != 1 {
		t.Fatalf("after hiding from the second date: shown %v, later dates %d", got, hidden.LaterDates)
	}
	f.request(t, "POST", "/admin/v1/events/"+dates[1]+"/unhide", events.AdminUnhide{Command: f.versioned(hidden.UpdatedAt), LaterDates: true}, http.StatusOK)
	if got := shown(); !reflect.DeepEqual(got, []bool{true, true, true, false}) {
		t.Fatalf("after restoring from the second date: shown %v, want the date hidden on its own still hidden", got)
	}
	actions := func(id string) []adminaudit.Action {
		return f.auditActions(t, adminaudit.EntityEvent, id)
	}
	if got := actions(dates[2]); !reflect.DeepEqual(got[:2], []adminaudit.Action{adminaudit.ActionEventUnhidden, adminaudit.ActionEventHidden}) {
		t.Fatalf("audit of a later date = %v, want its own hide and restore", got)
	}
}

func TestContentWhoseOwnerDeletedTheirAccountCannotBeRestored(t *testing.T) {
	t.Parallel()
	f := newCatalogFixture(t)
	event := f.newEvent(t, events.CreateInput{Title: "Orphan Night", StartsAt: farFuture()})
	team := f.newTeam(t, "Orphan Team")
	hiddenEvent := f.hideEvent(t, event.ID, false)
	teamCommand := adminmutation.HideCommand{Command: f.command, Category: "other"}
	current, err := f.teamStore.GetAdmin(t.Context(), team.ID)
	if err != nil {
		t.Fatal(err)
	}
	teamCommand.ExpectedUpdatedAt = current.UpdatedAt
	hiddenTeam, err := f.teamStore.HideAdmin(t.Context(), team.ID, teamCommand)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.user.DeleteAccount(t.Context(), catalogTargetID); err != nil {
		t.Fatal(err)
	}
	for path, body := range map[string]any{
		"/admin/v1/events/" + event.ID + "/unhide": events.AdminUnhide{Command: f.versioned(hiddenEvent.UpdatedAt)},
		"/admin/v1/teams/" + team.ID + "/unhide":   f.versioned(hiddenTeam.UpdatedAt),
	} {
		if got := f.request(t, "POST", path, body, http.StatusConflict).Body.String(); got != `{"error":"content_owner_deleted"}`+"\n" {
			t.Fatalf("%s = %s", path, got)
		}
	}
}

func TestOrganizersNeverSeeWhatAnAdminDidInTheActivityLog(t *testing.T) {
	t.Parallel()
	f := newContentFixture(t)
	ctx := t.Context()
	// The public log records the host team's name when the host changes.
	if _, err := f.eventStore.Update(ctx, events.UpdateParams{UpdateInput: events.UpdateInput{
		Slug: f.event.Slug, EditorUserID: catalogTargetID, Title: "Rude Cup", HostSchoolID: catalogSchoolID,
		GameIDs: []string{f.gameID}, Visibility: events.VisibilityPublic, Format: events.FormatOnline,
		Audience: events.AudienceOpen, EventType: events.EventTypeTournament, Timezone: "UTC",
		StartsAt: f.event.StartsAt, EndsAt: f.event.EndsAt,
	}}); err != nil {
		t.Fatal(err)
	}
	logged := func(editor bool) string {
		t.Helper()
		page, err := f.eventStore.Activity(ctx, f.event.ID, editor, nil, 50)
		if err != nil {
			t.Fatal(err)
		}
		encoded, err := json.Marshal(page)
		if err != nil {
			t.Fatal(err)
		}
		return string(encoded)
	}
	before := []string{logged(true), logged(false)}
	if !strings.Contains(before[1], "Rude Team") {
		t.Fatalf("public log = %s, want the former host team", before[1])
	}

	hidden := f.hideEvent(t, f.event.ID, false)
	f.request(t, "POST", "/admin/v1/events/"+f.event.ID+"/unhide", events.AdminUnhide{Command: f.versioned(hidden.UpdatedAt)}, http.StatusOK)
	if after := []string{logged(true), logged(false)}; !reflect.DeepEqual(after, before) {
		t.Fatalf("activity after an admin hid and restored the event = %v\nwant %v", after, before)
	}

	f.request(t, "POST", "/admin/v1/teams/"+f.team.ID+"/hide", adminmutation.HideCommand{Command: f.versioned(f.getTeam(t).UpdatedAt), Category: "offensive"}, http.StatusOK)
	for _, log := range []string{logged(true), logged(false)} {
		if strings.Contains(log, "Rude Team") || !strings.Contains(log, "Removed team") {
			t.Fatalf("activity with the host team hidden = %s, want its name taken out", log)
		}
	}
}

func TestEventAndTeamListsFilterByStateAndTime(t *testing.T) {
	t.Parallel()
	f := newCatalogFixture(t)
	f.newEvent(t, events.CreateInput{Title: "Shown Night", StartsAt: farFuture()})
	hidden := f.newEvent(t, events.CreateInput{Title: "Hidden Night", StartsAt: farFuture(), Visibility: events.VisibilityPrivate})
	f.hideEvent(t, hidden.ID, false)
	cancelled := f.newEvent(t, events.CreateInput{Title: "Cancelled Night", StartsAt: farFuture()})
	if err := f.eventStore.Delete(t.Context(), cancelled.Slug, catalogTargetID); err != nil {
		t.Fatal(err)
	}
	past := f.newEvent(t, events.CreateInput{Title: "Past Night", StartsAt: farFuture()})
	if _, err := f.pool.Exec(t.Context(), `UPDATE events SET starts_at = '2020-01-01', ends_at = '2020-01-02' WHERE id = $1::uuid`, past.ID); err != nil {
		t.Fatal(err)
	}
	f.newTeam(t, "Shown Team")
	other := dbtest.InsertUser(t, f.pool, catalogSchoolID, "other-owner@example.edu", "Other Owner", dbtest.VerifiedEmail())
	if _, err := f.pool.Exec(t.Context(), `UPDATE events SET creator_user_id = $1::uuid WHERE id = $2::uuid`, other, past.ID); err != nil {
		t.Fatal(err)
	}
	eventTitles := func(query string) []string {
		t.Helper()
		page := decodeCatalog[struct {
			Events []events.AdminEventSummary `json:"events"`
		}](t, f.request(t, "GET", "/admin/v1/events"+query, nil, http.StatusOK))
		titles := []string{}
		for _, event := range page.Events {
			titles = append(titles, event.Title)
		}
		return titles
	}
	got := map[string][]string{}
	for _, query := range []string{"", "?state=active", "?state=inactive", "?state=deleted", "?when=past", "?q=shown&when=upcoming", "?owner=" + other} {
		got[query] = eventTitles(query)
	}
	want := map[string][]string{
		"":                       {"Past Night", "Cancelled Night", "Hidden Night", "Shown Night"},
		"?state=active":          {"Past Night", "Shown Night"},
		"?state=inactive":        {"Hidden Night"},
		"?state=deleted":         {"Cancelled Night"},
		"?when=past":             {"Past Night"},
		"?q=shown&when=upcoming": {"Shown Night"},
		"?owner=" + other:        {"Past Night"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("event lists = %v\nwant %v", got, want)
	}
	f.request(t, "GET", "/admin/v1/events?when=someday", nil, http.StatusBadRequest)
	f.request(t, "GET", "/admin/v1/events?owner=someone", nil, http.StatusBadRequest)

	team := decodeCatalog[struct {
		Teams []teams.AdminTeamSummary `json:"teams"`
	}](t, f.request(t, "GET", "/admin/v1/teams?q=shown&state=active&owner="+catalogTargetID, nil, http.StatusOK))
	if len(team.Teams) != 1 || team.Teams[0].Name != "Shown Team" || team.Teams[0].Owner.UserID != catalogTargetID {
		t.Fatalf("teams = %+v", team.Teams)
	}
	if body := f.request(t, "GET", "/admin/v1/teams?owner="+other, nil, http.StatusOK).Body.String(); !strings.Contains(body, `"teams":[]`) {
		t.Fatalf("teams of someone who owns none = %s", body)
	}
	for _, path := range []string{"/admin/v1/events/" + hidden.ID, "/admin/v1/teams/" + team.Teams[0].ID} {
		if body := f.request(t, "GET", path, nil, http.StatusOK).Body.String(); strings.Contains(body, "must-not-leak") {
			t.Fatalf("%s shows a password hash: %s", path, body)
		}
	}
}

func TestHidingNeedsACurrentVersionACategoryAndAReason(t *testing.T) {
	t.Parallel()
	f := newCatalogFixture(t)
	event := f.newEvent(t, events.CreateInput{Title: "Guarded Night", StartsAt: farFuture()})
	updatedAt := f.getEvent(t, event.ID).UpdatedAt
	path := "/admin/v1/events/" + event.ID + "/hide"
	noReason := f.versioned(updatedAt)
	noReason.Reason = " "
	f.request(t, "POST", path, events.AdminHide{HideCommand: adminmutation.HideCommand{Command: f.versioned(updatedAt), Category: "boring"}}, http.StatusBadRequest)
	f.request(t, "POST", path, events.AdminHide{HideCommand: adminmutation.HideCommand{Command: noReason, Category: "spam"}}, http.StatusBadRequest)
	conflict := decodeCatalog[struct {
		Error   string            `json:"error"`
		Current events.AdminEvent `json:"current"`
	}](t, f.request(t, "POST", path, events.AdminHide{HideCommand: adminmutation.HideCommand{Command: f.versioned(updatedAt.Add(-time.Second)), Category: "spam"}}, http.StatusConflict))
	if conflict.Error != "admin_record_conflict" || conflict.Current.ID != event.ID || conflict.Current.HiddenAt != nil {
		t.Fatalf("stale hide = %+v, want the current event, still shown", conflict)
	}
}
