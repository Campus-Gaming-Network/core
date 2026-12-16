package events

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
)

func TestPostgresRepositoryFiltersEventsByHostSchoolState(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	pool := dbtest.NewMigratedPool(t, "events")

	school := func(name, slug, state string) string {
		t.Helper()
		id := dbtest.InsertSchool(t, pool, name, slug)
		if _, err := pool.Exec(ctx, `UPDATE schools SET state = $2 WHERE id = $1::uuid`, id, state); err != nil {
			t.Fatalf("set state: %v", err)
		}
		return id
	}
	oregon := school("Oregon School", "oregon-school", "OR")
	otherOregon := school("Other Oregon School", "other-oregon-school", "OR")
	ohio := school("Ohio School", "ohio-school", "OH")
	userID := dbtest.InsertUser(t, pool, oregon, "state@example.test", "State Organizer")
	var gameID string
	if err := pool.QueryRow(ctx, `
		INSERT INTO games (name, slug) VALUES ('State Game', 'state-game') RETURNING id::text
	`).Scan(&gameID); err != nil {
		t.Fatalf("insert game: %v", err)
	}

	repository := NewPostgresRepository(pool)
	for day, host := range []struct{ title, schoolID string }{
		{"Oregon Night", oregon}, {"Other Oregon Night", otherOregon}, {"Ohio Night", ohio},
	} {
		startsAt := time.Date(2031, time.May, day+1, 19, 0, 0, 0, time.UTC)
		if _, err := repository.Create(ctx, CreateParams{CreateInput: CreateInput{
			Title: host.title, CreatorUserID: userID, HostSchoolID: host.schoolID, GameIDs: []string{gameID},
			Visibility: VisibilityPublic, Format: FormatOnline, Audience: AudienceOpen, EventType: EventTypeGameNight,
			StartsAt: startsAt, EndsAt: startsAt.Add(time.Hour), Timezone: "UTC",
		}}); err != nil {
			t.Fatalf("Create(%s) error = %v", host.title, err)
		}
	}

	listed := map[string][]string{}
	for _, state := range []string{"OR", " oh ", "Oregon", ""} {
		params := ListParams{State: state}
		events, err := repository.ListPublic(ctx, params)
		if err != nil {
			t.Fatalf("ListPublic(%q) error = %v", state, err)
		}
		count, _, err := repository.CountPublic(ctx, params)
		if err != nil {
			t.Fatalf("CountPublic(%q) error = %v", state, err)
		}
		titles := []string{}
		for _, event := range events {
			titles = append(titles, event.Title)
		}
		if count != len(titles) {
			t.Fatalf("CountPublic(%q) = %d, want %d", state, count, len(titles))
		}
		listed[state] = titles
	}
	want := map[string][]string{
		"OR":     {"Oregon Night", "Other Oregon Night"},
		" oh ":   {"Ohio Night"},
		"Oregon": {"Oregon Night", "Other Oregon Night", "Ohio Night"},
		"":       {"Oregon Night", "Other Oregon Night", "Ohio Night"},
	}
	if !reflect.DeepEqual(listed, want) {
		t.Fatalf("listed = %v, want %v", listed, want)
	}
}
