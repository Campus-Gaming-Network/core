package events

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
)

func TestPostgresRepositoryListsTheEndedEventsAUserWentTo(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	pool := dbtest.NewMigratedPool(t, "attended_events")
	schoolID := dbtest.InsertSchool(t, pool, "Attended School", "attended-school")
	creatorID := dbtest.InsertUser(t, pool, schoolID, "attended-creator@example.test", "Creator")
	goerID := dbtest.InsertUser(t, pool, schoolID, "attended-goer@example.test", "Goer")
	var gameID string
	if err := pool.QueryRow(ctx, `
		INSERT INTO games (name, slug) VALUES ('Attended Game', 'attended-game') RETURNING id::text
	`).Scan(&gameID); err != nil {
		t.Fatalf("insert game: %v", err)
	}
	repository := NewPostgresRepository(pool)
	first := time.Date(2030, time.April, 1, 18, 0, 0, 0, time.UTC)
	create := func(title string, startsAt time.Time, eventType string) Event {
		t.Helper()
		event, err := repository.Create(ctx, CreateParams{CreateInput: CreateInput{
			Title: title, CreatorUserID: creatorID, HostSchoolID: schoolID, GameIDs: []string{gameID},
			Visibility: VisibilityPublic, Format: FormatOnline, Audience: AudienceOpen, EventType: eventType,
			StartsAt: startsAt, EndsAt: startsAt.Add(time.Hour), Timezone: "UTC",
		}})
		if err != nil {
			t.Fatalf("Create(%s) error = %v", title, err)
		}
		return event
	}
	exec := func(label string, query string, arguments ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, query, arguments...); err != nil {
			t.Fatalf("%s: %v", label, err)
		}
	}

	going := create("Going Night", first, EventTypeGameNight)
	maybe := create("Maybe Night", first.Add(24*time.Hour), EventTypeGameNight)
	interested := create("Interested Night", first.Add(48*time.Hour), EventTypeGameNight)
	soloCup := create("Solo Cup", first.Add(72*time.Hour), EventTypeTournament)
	teamCup := create("Team Cup", first.Add(96*time.Hour), EventTypeTournament)
	withdrawnCup := create("Withdrawn Cup", first.Add(120*time.Hour), EventTypeTournament)
	upcoming := create("Upcoming Night", first.Add(240*time.Hour), EventTypeGameNight)

	exec("insert rsvps", `
		INSERT INTO event_rsvps (event_id, user_id, response)
		VALUES ($1::uuid, $4::uuid, 'yes'), ($2::uuid, $4::uuid, 'maybe'), ($3::uuid, $4::uuid, 'yes')
	`, going.ID, maybe.ID, upcoming.ID, goerID)
	exec("insert interest", `INSERT INTO event_interests (event_id, user_id) VALUES ($1::uuid, $2::uuid)`, interested.ID, goerID)
	exec("insert tournaments and entries", `
		WITH solo AS (
		    INSERT INTO tournaments (event_id, game_id, entry_type, format, status)
		    VALUES ($1::uuid, $4::uuid, 'solo', 'single_elimination', 'completed') RETURNING id),
		team_cup AS (
		    INSERT INTO tournaments (event_id, game_id, entry_type, team_size, format, status)
		    VALUES ($2::uuid, $4::uuid, 'team', 2, 'single_elimination', 'completed') RETURNING id),
		withdrawn AS (
		    INSERT INTO tournaments (event_id, game_id, entry_type, format, status)
		    VALUES ($3::uuid, $4::uuid, 'solo', 'single_elimination', 'completed') RETURNING id),
		squad AS (
		    INSERT INTO teams (owner_user_id, name, slug, password_hash)
		    VALUES ($6::uuid, 'Squad', 'squad', 'hash') RETURNING id),
		team_entry AS (
		    INSERT INTO tournament_entries (tournament_id, team_id, registered_by_user_id)
		    SELECT team_cup.id, squad.id, $6::uuid FROM team_cup, squad RETURNING id, tournament_id),
		roster AS (
		    INSERT INTO tournament_entry_players (entry_id, tournament_id, user_id)
		    SELECT id, tournament_id, $5::uuid FROM team_entry)
		INSERT INTO tournament_entries (tournament_id, user_id, registered_by_user_id, status)
		SELECT solo.id, $5::uuid, $5::uuid, 'registered' FROM solo
		UNION ALL
		SELECT withdrawn.id, $5::uuid, $5::uuid, 'withdrawn' FROM withdrawn
	`, soloCup.ID, teamCup.ID, withdrawnCup.ID, gameID, goerID, creatorID)

	// Everything but the upcoming event has ended.
	repository.now = func() time.Time { return first.Add(200 * time.Hour) }
	page, err := repository.ListAttended(ctx, goerID, nil, 10)
	if err != nil {
		t.Fatalf("ListAttended() error = %v", err)
	}
	titles := make([]string, 0, len(page.Events))
	for _, event := range page.Events {
		titles = append(titles, event.Title)
	}
	if want := []string{teamCup.Title, soloCup.Title, going.Title}; !reflect.DeepEqual(titles, want) || page.NextCursor != "" {
		t.Fatalf("ListAttended() = %v, cursor %q; want %v and no cursor", titles, page.NextCursor, want)
	}

	// Once the upcoming event ends, it moves into the list.
	repository.now = func() time.Time { return upcoming.EndsAt }
	page, err = repository.ListAttended(ctx, goerID, nil, 1)
	if err != nil {
		t.Fatalf("ListAttended() after the last event error = %v", err)
	}
	if len(page.Events) != 1 || page.Events[0].Title != upcoming.Title || page.NextCursor == "" {
		t.Fatalf("ListAttended() first page = %#v, want the newly ended event and a cursor", page)
	}
}
