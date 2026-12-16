package events

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"
	"testing"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
)

func TestTournamentActionsAppearInTheEventActivityLog(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	pool := dbtest.NewMigratedPool(t, "events")
	schoolID := dbtest.InsertSchool(t, pool, "Log School", "log-school")
	user := func(email, name string) string {
		return dbtest.InsertUser(t, pool, schoolID, email, name, dbtest.VerifiedEmail())
	}
	organizer := user("log-organizer@example.test", "Organizer")
	approved := user("log-approved@example.test", "Approved Player")
	declined := user("log-declined@example.test", "Declined Player")
	removed := user("log-removed@example.test", "Removed Player")
	waiting := user("log-waiting@example.test", "Waiting Player")
	outsider := user("log-outsider@example.test", "Outsider")
	var gameID string
	if err := pool.QueryRow(ctx, `
		INSERT INTO games (name, slug) VALUES ('Log Game', 'log-game') RETURNING id::text
	`).Scan(&gameID); err != nil {
		t.Fatalf("insert game: %v", err)
	}

	repository := NewPostgresRepository(pool)
	startsAt := time.Date(2031, time.June, 1, 18, 0, 0, 0, time.UTC)
	event, err := repository.Create(ctx, CreateParams{CreateInput: CreateInput{
		Title: "Log Cup", CreatorUserID: organizer, HostSchoolID: schoolID, GameIDs: []string{gameID},
		Visibility: VisibilityPublic, Format: FormatOnline, Audience: AudienceOpen, EventType: EventTypeTournament,
		StartsAt: startsAt, EndsAt: startsAt.Add(4 * time.Hour), Timezone: "UTC",
	}})
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	slug := event.Slug
	if _, _, err := repository.PutTournament(ctx, TournamentInput{
		Slug: slug, EditorUserID: organizer, GameID: gameID, EntryType: EntrySolo,
		RegistrationMode: RegistrationApproval,
	}); err != nil {
		t.Fatalf("PutTournament() error = %v", err)
	}
	if _, err := repository.SetTournamentStatus(ctx, slug, organizer, TournamentRegistrationOpen); err != nil {
		t.Fatalf("open registration: %v", err)
	}
	request := func(userID string) string {
		t.Helper()
		entry, err := repository.Register(ctx, RegisterInput{Slug: slug, UserID: userID})
		if err != nil {
			t.Fatalf("Register() error = %v", err)
		}
		return entry.ID
	}
	decide := func(entryID string, approve bool) {
		t.Helper()
		if _, err := repository.DecideEntry(ctx, slug, organizer, entryID, approve); err != nil {
			t.Fatalf("DecideEntry(%t) error = %v", approve, err)
		}
	}
	approvedEntry := request(approved)
	decide(approvedEntry, true)
	decide(request(declined), false)
	removedEntry := request(removed)
	decide(removedEntry, true)
	if err := repository.DeleteEntry(ctx, slug, organizer, removedEntry); err != nil {
		t.Fatalf("remove entry: %v", err)
	}
	if err := repository.DeleteEntry(ctx, slug, approved, approvedEntry); err != nil {
		t.Fatalf("withdraw entry: %v", err)
	}
	request(waiting)
	if _, err := repository.SetTournamentStatus(ctx, slug, organizer, TournamentCancelled); err != nil {
		t.Fatalf("cancel tournament: %v", err)
	}

	eventID := event.ID
	logged := func(editor bool) []string {
		t.Helper()
		page, err := repository.Activity(ctx, eventID, editor, nil, MaximumActivityLimit)
		if err != nil {
			t.Fatalf("Activity() error = %v", err)
		}
		lines := []string{}
		for i := len(page.Entries) - 1; i >= 0; i-- {
			entry := page.Entries[i]
			actor := "-"
			if entry.Actor != nil {
				actor = entry.Actor.Name
			}
			changes, err := json.Marshal(entry.Changes)
			if err != nil {
				t.Fatal(err)
			}
			lines = append(lines, fmt.Sprintf("%s by %s (%s) %s", entry.Action, actor, entry.Visibility, changes))
		}
		return lines
	}

	want := []string{
		`event.created by Organizer (editors) []`,
		`event.tournament_created by Organizer (editors) []`,
		`event.tournament_status by Organizer (editors) [{"field":"status","before":"draft","after":"registration_open"}]`,
		`event.entry_requested by Approved Player (editors) [{"field":"entrant","after":{"name":"Approved Player"}}]`,
		`event.entry_approved by Organizer (editors) [{"field":"entrant","after":{"name":"Approved Player"}}]`,
		`event.entry_requested by Declined Player (editors) [{"field":"entrant","after":{"name":"Declined Player"}}]`,
		`event.entry_declined by Organizer (editors) [{"field":"entrant","after":{"name":"Declined Player"}}]`,
		`event.entry_requested by Removed Player (editors) [{"field":"entrant","after":{"name":"Removed Player"}}]`,
		`event.entry_approved by Organizer (editors) [{"field":"entrant","after":{"name":"Removed Player"}}]`,
		`event.entry_removed by Organizer (editors) [{"field":"entrant","after":{"name":"Removed Player"}}]`,
		`event.entry_withdrawn by Approved Player (editors) [{"field":"entrant","after":{"name":"Approved Player"}}]`,
		`event.entry_requested by Waiting Player (editors) [{"field":"entrant","after":{"name":"Waiting Player"}}]`,
		`event.entry_declined by Organizer (editors) [{"field":"entrant","after":{"name":"Waiting Player"}}]`,
		`event.tournament_status by Organizer (editors) [{"field":"status","before":"registration_open","after":"cancelled"}]`,
	}
	if got := logged(true); !reflect.DeepEqual(got, want) {
		t.Fatalf("editor's log =\n%#v\nwant\n%#v", got, want)
	}
	if got := logged(false); !reflect.DeepEqual(got, []string{}) {
		t.Fatalf("%s's log = %#v, want none of the tournament entries", outsider, got)
	}
}
