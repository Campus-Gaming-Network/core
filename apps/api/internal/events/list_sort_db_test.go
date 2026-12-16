package events

import (
	"context"
	"reflect"
	"testing"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/pagecursor"
)

func TestPostgresRepositoryListsPublicEventsByRecentlyAddedAndCountsThem(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	fixture := newLifecycleFixture(t, "list_sort")
	repository := fixture.repository
	first := time.Date(2030, time.June, 1, 18, 0, 0, 0, time.UTC)
	// Start order is A, B, C; the order they were added is C, A, B.
	added := map[string]time.Time{
		"A": first.Add(-48 * time.Hour),
		"B": first.Add(-24 * time.Hour),
		"C": first.Add(-72 * time.Hour),
	}
	events := map[string]Event{}
	for index, name := range []string{"A", "B", "C"} {
		event := fixture.create(t, "Night "+name, first.Add(time.Duration(index)*24*time.Hour))
		if _, err := repository.pool.Exec(ctx, `UPDATE events SET created_at = $2 WHERE id = $1::uuid`, event.ID, added[name]); err != nil {
			t.Fatalf("set created_at: %v", err)
		}
		event.CreatedAt = added[name]
		events[name] = event
	}
	repository.now = func() time.Time { return first.Add(-time.Hour) }
	titles := func(params ListParams) []string {
		t.Helper()
		listed, err := repository.ListPublic(ctx, params)
		if err != nil {
			t.Fatalf("ListPublic(%+v) error = %v", params, err)
		}
		names := make([]string, 0, len(listed))
		for _, event := range listed {
			names = append(names, event.Title)
		}
		return names
	}
	at := func(name string) *pagecursor.Cursor {
		return &pagecursor.Cursor{Timestamp: events[name].CreatedAt, ID: events[name].ID}
	}

	got := map[string][]string{
		"soonest":         titles(ListParams{Limit: 10}),
		"recent":          titles(ListParams{Sort: SortRecent, Limit: 10}),
		"recent after B":  titles(ListParams{Sort: SortRecent, Limit: 10, After: at("B")}),
		"recent before C": titles(ListParams{Sort: SortRecent, Limit: 1, Before: at("C")}),
	}
	want := map[string][]string{
		"soonest":         {"Night A", "Night B", "Night C"},
		"recent":          {"Night B", "Night A", "Night C"},
		"recent after B":  {"Night A", "Night C"},
		"recent before C": {"Night A"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("lists = %v, want %v", got, want)
	}

	count, capped, err := repository.CountPublic(ctx, ListParams{Sort: SortRecent, After: at("B"), Limit: 1})
	if err != nil || count != 3 || capped {
		t.Fatalf("CountPublic() = %d, %t, %v; want 3 regardless of cursor and limit", count, capped, err)
	}
	if _, err := repository.pool.Exec(ctx, `
		INSERT INTO events (creator_user_id, host_school_id, title, slug, description, visibility, format, starts_at, ends_at, timezone)
		SELECT $1::uuid, $2::uuid, 'Extra ' || n, 'extra-' || n, '', 'public', 'online', $3::timestamptz, $3::timestamptz + INTERVAL '1 hour', 'UTC'
		FROM generate_series(1, $4::int) AS n
	`, fixture.creatorID, fixture.schoolID, first, MaximumListCount); err != nil {
		t.Fatalf("insert extra events: %v", err)
	}
	count, capped, err = repository.CountPublic(ctx, ListParams{})
	if err != nil || count != MaximumListCount || !capped {
		t.Fatalf("CountPublic() past the cap = %d, %t, %v; want %d and capped", count, capped, err, MaximumListCount)
	}
}
