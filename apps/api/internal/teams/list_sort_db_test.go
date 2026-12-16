package teams

import (
	"context"
	"reflect"
	"testing"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/pagecursor"
)

func TestPostgresRepositoryListsTeamsByNameAndCountsThem(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	pool := dbtest.NewMigratedPool(t, "team_list_sort")
	schoolID := dbtest.InsertSchool(t, pool, "Sort School", "sort-school")
	ownerID := dbtest.InsertUser(t, pool, schoolID, "sort-owner@example.test", "Owner")
	// Created in the order Owls, Bears, Cats, so newest first is Cats, Bears, Owls.
	ids := map[string]string{}
	for index, name := range []string{"Owls", "Bears", "Cats"} {
		var id string
		if err := pool.QueryRow(ctx, `
			INSERT INTO teams (owner_user_id, name, slug, password_hash, created_at)
			VALUES ($1::uuid, $2, LOWER($2), 'hash', TIMESTAMPTZ '2030-01-01 00:00:00+00' + $3 * INTERVAL '1 day')
			RETURNING id::text
		`, ownerID, name, index).Scan(&id); err != nil {
			t.Fatalf("insert team %s: %v", name, err)
		}
		ids[name] = id
	}
	repository := NewPostgresRepository(pool)
	names := func(params ListParams) []string {
		t.Helper()
		listed, err := repository.ListPublic(ctx, params)
		if err != nil {
			t.Fatalf("ListPublic(%+v) error = %v", params, err)
		}
		result := make([]string, 0, len(listed))
		for _, team := range listed {
			result = append(result, team.Name)
		}
		return result
	}
	key := func(name string) *pagecursor.KeyCursor {
		return &pagecursor.KeyCursor{Key: map[string]string{"Owls": "owls", "Bears": "bears", "Cats": "cats"}[name], ID: ids[name]}
	}

	got := map[string][]string{
		"newest":            names(ListParams{Limit: 10}),
		"name":              names(ListParams{Sort: SortName, Limit: 10}),
		"name after Bears":  names(ListParams{Sort: SortName, Limit: 10, AfterKey: key("Bears")}),
		"name before Owls":  names(ListParams{Sort: SortName, Limit: 1, BeforeKey: key("Owls")}),
		"unknown is newest": names(ListParams{Sort: "popular", Limit: 10}),
	}
	want := map[string][]string{
		"newest":            {"Cats", "Bears", "Owls"},
		"name":              {"Bears", "Cats", "Owls"},
		"name after Bears":  {"Cats", "Owls"},
		"name before Owls":  {"Cats"},
		"unknown is newest": {"Cats", "Bears", "Owls"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("lists = %v, want %v", got, want)
	}
	count, capped, err := repository.CountPublic(ctx, ListParams{Sort: SortName, AfterKey: key("Bears"), Limit: 1})
	if err != nil || count != 3 || capped {
		t.Fatalf("CountPublic() = %d, %t, %v; want 3 regardless of cursor and limit", count, capped, err)
	}
}
