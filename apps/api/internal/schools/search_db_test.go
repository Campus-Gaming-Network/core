package schools

import (
	"context"
	"slices"
	"testing"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
)

// The names come from the persona test: searching "Lehigh" listed a beauty
// school's branch above Lehigh University. A schema of its own keeps catalog
// rows from other tests out of the results.
func TestListRanksNamePrefixThenWordThenMainCampus(t *testing.T) {
	pool := dbtest.NewMigratedPool(t, "search")
	ctx := context.Background()

	for _, school := range []struct {
		name       string
		alias      string
		mainCampus bool
	}{
		{"Empire Beauty School-Lehigh Valley", "", false},
		{"Lehigh Carbon Community College", "", false},
		{"Lehigh University", "", true},
		{"Northampton Community College", "Lehigh area campus", true},
		{"Penn State Lehigh Valley", "", false},
		{"Bethlehigh Academy", "", true},
	} {
		if _, err := pool.Exec(ctx, `
			INSERT INTO schools (name, alias, slug, is_main_campus) VALUES ($1, NULLIF($2, ''), $3, $4)
		`, school.name, school.alias, school.name, school.mainCampus); err != nil {
			t.Fatalf("insert %s: %v", school.name, err)
		}
	}

	found, err := NewPostgresRepository(pool).List(ctx, ListParams{Query: "lehigh"})
	if err != nil {
		t.Fatalf("List() error = %v", err)
	}
	names := make([]string, 0, len(found))
	for _, school := range found {
		names = append(names, school.Name)
	}
	want := []string{
		"Lehigh University",
		"Lehigh Carbon Community College",
		"Northampton Community College",
		"Empire Beauty School-Lehigh Valley",
		"Penn State Lehigh Valley",
		"Bethlehigh Academy",
	}
	if !slices.Equal(names, want) {
		t.Fatalf("List(lehigh) names = %q, want %q", names, want)
	}
}
