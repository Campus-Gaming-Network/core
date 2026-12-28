package events

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/pagecursor"
)

func TestPostgresRepositoryFiltersEventsToFollowedSchools(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	pool := dbtest.NewMigratedPool(t, "events")

	home := dbtest.InsertSchool(t, pool, "Home School", "followed-home")
	first := dbtest.InsertSchool(t, pool, "First Followed", "followed-first")
	second := dbtest.InsertSchool(t, pool, "Second Followed", "followed-second")
	dropped := dbtest.InsertSchool(t, pool, "Dropped Follow", "followed-dropped")
	stranger := dbtest.InsertSchool(t, pool, "Stranger School", "followed-stranger")
	viewer := dbtest.InsertUser(t, pool, home, "follower@example.test", "Follower")
	other := dbtest.InsertUser(t, pool, stranger, "other@example.test", "Other")
	if _, err := pool.Exec(ctx, `
		INSERT INTO user_school_follows (user_id, school_id, deleted_at) VALUES
			($1::uuid, $2::uuid, NULL), ($1::uuid, $3::uuid, NULL), ($1::uuid, $4::uuid, NOW()),
			($5::uuid, $6::uuid, NULL)
	`, viewer, first, second, dropped, other, stranger); err != nil {
		t.Fatalf("insert follows: %v", err)
	}
	var gameID string
	if err := pool.QueryRow(ctx, `
		INSERT INTO games (name, slug) VALUES ('Followed Game', 'followed-game') RETURNING id::text
	`).Scan(&gameID); err != nil {
		t.Fatalf("insert game: %v", err)
	}

	repository := NewPostgresRepository(pool)
	for day, host := range []struct{ title, schoolID string }{
		{"Home Night", home}, {"First Night", first}, {"Second Night", second},
		{"Dropped Night", dropped}, {"Stranger Night", stranger},
	} {
		startsAt := time.Date(2031, time.June, day+1, 19, 0, 0, 0, time.UTC)
		if _, err := repository.Create(ctx, CreateParams{CreateInput: CreateInput{
			Title: host.title, CreatorUserID: other, HostSchoolID: host.schoolID, GameIDs: []string{gameID},
			Visibility: VisibilityPublic, Format: FormatOnline, Audience: AudienceOpen, EventType: EventTypeGameNight,
			StartsAt: startsAt, EndsAt: startsAt.Add(time.Hour), Timezone: "UTC",
		}}); err != nil {
			t.Fatalf("Create(%s) error = %v", host.title, err)
		}
	}

	// Two to a page, so the followed filter has to hold on the second page.
	var titles []string
	params := ListParams{FollowerID: viewer, Limit: 2}
	for page := 0; page < 3; page++ {
		events, err := repository.ListPublic(ctx, params)
		if err != nil {
			t.Fatalf("ListPublic(page %d) error = %v", page, err)
		}
		for _, event := range events {
			titles = append(titles, event.Title)
		}
		if len(events) < params.Limit {
			break
		}
		last := events[len(events)-1]
		params.After = &pagecursor.Cursor{Timestamp: last.StartsAt, ID: last.ID}
	}
	count, _, err := repository.CountPublic(ctx, ListParams{FollowerID: viewer})
	if err != nil {
		t.Fatalf("CountPublic() error = %v", err)
	}

	want := []string{"Home Night", "First Night", "Second Night"}
	if !reflect.DeepEqual(titles, want) || count != len(want) {
		t.Fatalf("followed events = %v (count %d), want %v", titles, count, want)
	}

	noSchool := dbtest.InsertUser(t, pool, "", "no-school@example.test", "No School")
	if _, err := pool.Exec(ctx, `
		INSERT INTO user_school_follows (user_id, school_id) VALUES ($1::uuid, $2::uuid)
	`, noSchool, first); err != nil {
		t.Fatalf("insert follow: %v", err)
	}
	events, err := repository.ListPublic(ctx, ListParams{FollowerID: noSchool, Limit: 10})
	if err != nil || len(events) != 1 || events[0].Title != "First Night" {
		t.Fatalf("followed events without a home school = %v, %v; want First Night", events, err)
	}
}
