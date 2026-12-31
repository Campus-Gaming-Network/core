package events

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
)

func TestPostgresRepositoryListsTheTournamentsAUserEntered(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	pool := dbtest.NewMigratedPool(t, "viewer_entries")
	schoolID := dbtest.InsertSchool(t, pool, "Entry School", "entry-school")
	captainID := dbtest.InsertUser(t, pool, schoolID, "entry-captain@example.test", "Captain")
	playerID := dbtest.InsertUser(t, pool, schoolID, "entry-player@example.test", "Player")
	outsiderID := dbtest.InsertUser(t, pool, schoolID, "entry-outsider@example.test", "Outsider")
	var gameID string
	if err := pool.QueryRow(ctx, `
		INSERT INTO games (name, slug) VALUES ('Entry Game', 'entry-game') RETURNING id::text
	`).Scan(&gameID); err != nil {
		t.Fatalf("insert game: %v", err)
	}
	var teamID string
	if err := pool.QueryRow(ctx, `
		INSERT INTO teams (owner_user_id, name, slug, password_hash)
		VALUES ($1::uuid, 'Squad', 'entry-squad', 'hash') RETURNING id::text
	`, captainID).Scan(&teamID); err != nil {
		t.Fatalf("insert team: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO team_members (team_id, user_id, role) VALUES ($1::uuid, $2::uuid, 'owner')
	`, teamID, captainID); err != nil {
		t.Fatalf("insert captain: %v", err)
	}

	repository := NewPostgresRepository(pool)
	first := time.Date(2031, time.April, 1, 18, 0, 0, 0, time.UTC)
	var all []Event
	create := func(title string, day int, tournamentStatus string, teamEntry bool, entryStatus string) Event {
		t.Helper()
		startsAt := first.AddDate(0, 0, day)
		event, err := repository.Create(ctx, CreateParams{CreateInput: CreateInput{
			Title: title, CreatorUserID: outsiderID, HostSchoolID: schoolID, GameIDs: []string{gameID},
			Visibility: VisibilityPublic, Format: FormatOnline, Audience: AudienceOpen, EventType: EventTypeTournament,
			StartsAt: startsAt, EndsAt: startsAt.Add(time.Hour), Timezone: "UTC",
		}})
		if err != nil {
			t.Fatalf("Create(%s) error = %v", title, err)
		}
		all = append(all, event)
		entryType, teamSize := "solo", any(nil)
		if teamEntry {
			entryType, teamSize = "team", 2
		}
		var tournamentID string
		if err := pool.QueryRow(ctx, `
			INSERT INTO tournaments (event_id, game_id, entry_type, team_size, format, status)
			VALUES ($1::uuid, $2::uuid, $3, $4, 'single_elimination', $5) RETURNING id::text
		`, event.ID, gameID, entryType, teamSize, tournamentStatus).Scan(&tournamentID); err != nil {
			t.Fatalf("insert tournament %s: %v", title, err)
		}
		if teamEntry {
			_, err = pool.Exec(ctx, `
				WITH entry AS (
				    INSERT INTO tournament_entries (tournament_id, team_id, registered_by_user_id, status)
				    VALUES ($1::uuid, $2::uuid, $3::uuid, $5) RETURNING id)
				INSERT INTO tournament_entry_players (entry_id, tournament_id, user_id)
				SELECT id, $1::uuid, $4::uuid FROM entry
			`, tournamentID, teamID, captainID, playerID, entryStatus)
		} else {
			_, err = pool.Exec(ctx, `
				INSERT INTO tournament_entries (tournament_id, user_id, registered_by_user_id, status)
				VALUES ($1::uuid, $2::uuid, $2::uuid, $3)
			`, tournamentID, playerID, entryStatus)
		}
		if err != nil {
			t.Fatalf("insert entry %s: %v", title, err)
		}
		return event
	}

	create("Ended Cup", 0, TournamentCompleted, false, EntryRegistered)
	teamCup := create("Team Cup", 12, TournamentRegistrationOpen, true, EntryRegistered)
	requested := create("Requested Cup", 11, TournamentRegistrationOpen, false, EntryPending)
	soloCup := create("Solo Cup", 10, TournamentInProgress, false, EntryRegistered)
	create("Withdrawn Cup", 13, TournamentRegistrationOpen, false, EntryWithdrawn)
	create("Cancelled Cup", 14, TournamentCancelled, false, EntryRegistered)
	repository.now = func() time.Time { return first.AddDate(0, 0, 5) }

	type row struct{ Title, Status string }
	for _, test := range []struct {
		name   string
		userID string
		want   []row
	}{
		{"player, alone and on a roster", playerID, []row{
			{soloCup.Title, EntryRegistered}, {requested.Title, EntryPending}, {teamCup.Title, EntryRegistered},
		}},
		{"captain who is not on the roster", captainID, []row{{teamCup.Title, EntryRegistered}}},
		{"organizer who did not enter", outsiderID, []row{}},
	} {
		listed, err := repository.ListUpcomingEntries(ctx, test.userID, 10)
		if err != nil {
			t.Fatalf("%s: ListUpcomingEntries() error = %v", test.name, err)
		}
		if err := repository.SetViewerEntryStatuses(ctx, test.userID, listed); err != nil {
			t.Fatalf("%s: SetViewerEntryStatuses() error = %v", test.name, err)
		}
		got := make([]row, 0, len(listed))
		for _, event := range listed {
			got = append(got, row{event.Title, event.ViewerEntryStatus})
		}
		if !reflect.DeepEqual(got, test.want) {
			t.Fatalf("%s: entries = %v, want %v", test.name, got, test.want)
		}
	}

	// A list row shows no status for a withdrawn entry or a cancelled
	// tournament.
	if err := repository.SetViewerEntryStatuses(ctx, playerID, all); err != nil {
		t.Fatalf("SetViewerEntryStatuses() error = %v", err)
	}
	got := map[string]string{}
	for _, event := range all {
		got[event.Title] = event.ViewerEntryStatus
	}
	want := map[string]string{
		"Ended Cup": EntryRegistered, "Team Cup": EntryRegistered, "Requested Cup": EntryPending,
		"Solo Cup": EntryRegistered, "Withdrawn Cup": "", "Cancelled Cup": "",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("statuses = %v, want %v", got, want)
	}
}
