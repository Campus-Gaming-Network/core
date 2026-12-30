package adminhttp

import (
	"maps"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/events"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/teams"
	"github.com/jackc/pgx/v5"
)

// messages lists the moderation messages written so far, by recipient, and
// deletes them so the next call returns only newer ones.
func (f catalogFixture) messages(t *testing.T) map[string][]string {
	t.Helper()
	rows, err := f.pool.Query(t.Context(), `
		WITH inbox AS (
		    DELETE FROM notifications n USING users u
		    WHERE u.id = n.user_id AND n.type IN ('event.hidden', 'event.restored', 'team.hidden', 'team.restored')
		    RETURNING u.email::text AS recipient, 'inbox ' || n.type || ': ' || n.title || ' | ' || n.body AS message
		), emails AS (
		    UPDATE email_outbox SET delivered_at = NOW()
		    WHERE delivered_at IS NULL AND (kind LIKE 'event_hidden%' OR kind LIKE 'team_hidden%' OR kind LIKE '%_restored')
		    RETURNING recipient, 'email ' || kind || ': ' || payload::text AS message
		)
		SELECT recipient, message FROM inbox
		UNION ALL
		SELECT recipient, message FROM emails
		ORDER BY 1, 2
	`)
	if err != nil {
		t.Fatal(err)
	}
	messages := map[string][]string{}
	var recipient, message string
	if _, err := pgx.ForEachRow(rows, []any{&recipient, &message}, func() error {
		messages[recipient] = append(messages[recipient], message)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return messages
}

func (f catalogFixture) setRSVP(t *testing.T, eventID, userID, response string) {
	t.Helper()
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO event_rsvps (event_id, user_id, response) VALUES ($1::uuid, $2::uuid, $3)`, eventID, userID, response); err != nil {
		t.Fatal(err)
	}
}

func (f catalogFixture) unhideEvent(t *testing.T, hidden events.AdminEvent, laterDates bool) {
	t.Helper()
	f.request(t, "POST", "/admin/v1/events/"+hidden.ID+"/unhide", events.AdminUnhide{Command: f.versioned(hidden.UpdatedAt), LaterDates: laterDates}, http.StatusOK)
}

func TestHidingAndRestoringAnEventTellsEachPersonInvolvedOnce(t *testing.T) {
	t.Parallel()
	f := newContentFixture(t)
	suspended := dbtest.InsertUser(t, f.pool, catalogSchoolID, "suspended@example.edu", "Suspended")
	declined := dbtest.InsertUser(t, f.pool, catalogSchoolID, "declined@example.edu", "Declined")
	if _, err := f.pool.Exec(t.Context(), `UPDATE users SET account_status = 'suspended' WHERE id = $1::uuid`, suspended); err != nil {
		t.Fatal(err)
	}
	f.setRSVP(t, f.event.ID, suspended, events.RSVPYes)
	f.setRSVP(t, f.event.ID, declined, events.RSVPNo)
	// Being an organizer decides the message, not the RSVP.
	f.setRSVP(t, f.event.ID, f.coOrganizer, events.RSVPMaybe)

	if told := f.getEvent(t, f.event.ID).PeopleTold; told != 3 {
		t.Fatalf("people told = %d, want the creator, co-organizer, and fan", told)
	}
	const when = "Thu, Mar 1, 2040, 6:00 PM UTC"
	hidden := f.hideEvent(t, f.event.ID, false)
	place := "the event at " + hidden.School.Name + " on " + when
	want := map[string][]string{
		"target@example.edu": {
			`email event_hidden: {"name": "Rude Cup", "slug": "` + f.event.Slug + `", "when": "` + when + `", "category": "offensive"}`,
			"inbox event.hidden: Your event was removed | Campus Gaming Network removed Rude Cup. Reason: Offensive or hateful. If you think this is a mistake, contact support.",
		},
		"co@example.edu": {"inbox event.hidden: An event you help organize was removed | Campus Gaming Network removed Rude Cup."},
		"fan@example.edu": {
			`email event_hidden_attendee: {"when": "` + when + `", "school_name": "` + hidden.School.Name + `"}`,
			"inbox event.hidden: Event removed | Campus Gaming Network removed " + place + ".",
		},
		"suspended@example.edu": {"inbox event.hidden: Event removed | Campus Gaming Network removed " + place + "."},
	}
	if got := f.messages(t); !reflect.DeepEqual(got, want) {
		t.Fatalf("after hiding = %v\nwant %v", got, want)
	}

	f.unhideEvent(t, hidden, false)
	want = map[string][]string{
		"target@example.edu": {
			`email event_restored: {"name": "Rude Cup", "slug": "` + f.event.Slug + `", "when": "` + when + `"}`,
			"inbox event.restored: Your event was restored | Campus Gaming Network restored Rude Cup.",
		},
		"co@example.edu":        {"inbox event.restored: An event you help organize was restored | Campus Gaming Network restored Rude Cup."},
		"fan@example.edu":       {"inbox event.restored: Event restored | Campus Gaming Network restored " + place + "."},
		"suspended@example.edu": {"inbox event.restored: Event restored | Campus Gaming Network restored " + place + "."},
	}
	if got := f.messages(t); !reflect.DeepEqual(got, want) {
		t.Fatalf("after restoring = %v\nwant %v", got, want)
	}

	// A second hide is news again; a refused one is not.
	f.hideEvent(t, f.event.ID, false)
	if got := f.messages(t); len(got["target@example.edu"]) != 2 || len(got["fan@example.edu"]) != 2 {
		t.Fatalf("after hiding again = %v, want an email and an inbox notice each", got)
	}
	f.request(t, "POST", "/admin/v1/events/"+f.event.ID+"/unhide", events.AdminUnhide{Command: f.versioned(hidden.UpdatedAt)}, http.StatusConflict)
	if got := f.messages(t); len(got) != 0 {
		t.Fatalf("after a refused restore = %v, want none", got)
	}
}

func TestHidingASeriesSendsOneMessageCoveringEachPersonsDates(t *testing.T) {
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
	regular := dbtest.InsertUser(t, f.pool, catalogSchoolID, "regular@example.edu", "Regular")
	last := dbtest.InsertUser(t, f.pool, catalogSchoolID, "last@example.edu", "Last")
	first := dbtest.InsertUser(t, f.pool, catalogSchoolID, "first@example.edu", "First")
	f.setRSVP(t, dates[0], first, events.RSVPYes)
	for _, date := range dates {
		f.setRSVP(t, date, regular, events.RSVPYes)
	}
	f.setRSVP(t, dates[3], last, events.RSVPMaybe)

	event := f.getEvent(t, dates[1])
	if got := []int{event.PeopleTold, event.PeopleToldWithLaterDates}; !reflect.DeepEqual(got, []int{2, 3}) {
		t.Fatalf("people told alone and with later dates = %v, want [2 3]", got)
	}
	f.hideEvent(t, dates[1], true)
	bodies := map[string]string{}
	for recipient, messages := range f.messages(t) {
		if len(messages) != 2 {
			t.Fatalf("%s got %v, want one email and one inbox notice", recipient, messages)
		}
		_, bodies[recipient], _ = strings.Cut(messages[1], " | ")
	}
	at := "Campus Gaming Network removed the event at " + event.School.Name + " on "
	want := map[string]string{
		"target@example.edu":  "Campus Gaming Network removed Weekly and 2 later dates. Reason: Offensive or hateful. If you think this is a mistake, contact support.",
		"regular@example.edu": at + "Thu, Mar 8, 2040, 6:00 PM UTC and 2 later dates.",
		"last@example.edu":    at + "Thu, Mar 22, 2040, 6:00 PM UTC.",
	}
	if !reflect.DeepEqual(bodies, want) {
		t.Fatalf("inbox notices = %v\nwant %v", bodies, want)
	}
}

func TestHidingAnEndedOrCancelledEventTellsNoAttendees(t *testing.T) {
	t.Parallel()
	f := newContentFixture(t)
	recipients := func() []string {
		t.Helper()
		return slices.Sorted(maps.Keys(f.messages(t)))
	}
	cancelled := f.newEvent(t, events.CreateInput{Title: "Cancelled Night", StartsAt: farFuture()})
	f.setRSVP(t, cancelled.ID, f.fan, events.RSVPYes)
	if err := f.eventStore.Delete(t.Context(), cancelled.Slug, catalogTargetID); err != nil {
		t.Fatal(err)
	}
	hidden := f.hideEvent(t, cancelled.ID, false)
	if got := recipients(); !reflect.DeepEqual(got, []string{"target@example.edu"}) {
		t.Fatalf("told about a cancelled event = %v, want its creator", got)
	}
	f.unhideEvent(t, hidden, false)
	if got := f.messages(t)["target@example.edu"]; len(got) != 2 || !strings.Contains(got[0], `"still_cancelled": true`) || !strings.Contains(got[1], "It is still cancelled.") {
		t.Fatalf("creator told about restoring a cancelled event = %v, want it still cancelled", got)
	}

	if _, err := f.pool.Exec(t.Context(), `UPDATE events SET starts_at = $2, ends_at = $3 WHERE id = $1::uuid`,
		f.event.ID, time.Date(2020, time.March, 1, 18, 0, 0, 0, time.UTC), time.Date(2020, time.March, 1, 20, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	f.hideEvent(t, f.event.ID, false)
	if got := recipients(); !reflect.DeepEqual(got, []string{"co@example.edu", "target@example.edu"}) {
		t.Fatalf("told about an ended event = %v, want its creator and co-organizer", got)
	}
}

func TestHidingAndRestoringATeamTellsItsOwnerAndMembers(t *testing.T) {
	t.Parallel()
	f := newContentFixture(t)
	team := f.getTeam(t)
	if team.PeopleTold != 2 {
		t.Fatalf("people told = %d, want the owner and the member", team.PeopleTold)
	}
	hidden := decodeCatalog[teams.AdminTeam](t, f.request(t, "POST", "/admin/v1/teams/"+f.team.ID+"/hide", adminmutation.HideCommand{
		Command: f.versioned(team.UpdatedAt), Category: "harassment",
	}, http.StatusOK))
	want := map[string][]string{
		"target@example.edu": {
			`email team_hidden: {"name": "Rude Team", "slug": "` + f.team.Slug + `", "category": "harassment"}`,
			"inbox team.hidden: Your team was removed | Campus Gaming Network removed Rude Team. Reason: Harassment. If you think this is a mistake, contact support.",
		},
		"fan@example.edu": {"inbox team.hidden: Team removed | Campus Gaming Network removed a team you belong to at " + team.School.Name + "."},
	}
	if got := f.messages(t); !reflect.DeepEqual(got, want) {
		t.Fatalf("after hiding = %v\nwant %v", got, want)
	}
	f.request(t, "POST", "/admin/v1/teams/"+f.team.ID+"/unhide", f.versioned(hidden.UpdatedAt), http.StatusOK)
	want = map[string][]string{
		"target@example.edu": {
			`email team_restored: {"name": "Rude Team", "slug": "` + f.team.Slug + `"}`,
			"inbox team.restored: Your team was restored | Campus Gaming Network restored Rude Team.",
		},
		"fan@example.edu": {"inbox team.restored: Team restored | Campus Gaming Network restored a team you belong to at " + team.School.Name + "."},
	}
	if got := f.messages(t); !reflect.DeepEqual(got, want) {
		t.Fatalf("after restoring = %v\nwant %v", got, want)
	}
}
