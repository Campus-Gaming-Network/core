package seed

import (
	"context"
	"testing"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
)

// Runs only when API_DATABASE_URL points at a migrated database. Seeding twice
// must return the same result and leave the same rows, and a reset must remove
// every demo row.
func TestEnsureDemoDataIsIdempotentAndResettable(t *testing.T) {
	ctx := context.Background()
	// The seed picks schools and games from the whole catalog, so it runs in a
	// schema of its own where no other package can delete a row it picked.
	pool := dbtest.NewMigratedPool(t, "seed")

	if _, err := pool.Exec(ctx, `
		INSERT INTO schools (name, slug) VALUES ('Demo Guard School', 'demo-guard-school')`); err != nil {
		t.Fatalf("insert school: %v", err)
	}

	options := DemoOptions{
		Password: "Password12345!",
		Seed:     7,
		Users:    40,
		Events:   80,
		Teams:    6,
		Now:      time.Date(2026, time.September, 30, 12, 0, 0, 0, time.UTC),
	}
	countDemoRows := func() [6]int {
		var counts [6]int
		if err := pool.QueryRow(ctx, `
			SELECT
				(SELECT COUNT(*) FROM users WHERE email LIKE '%@' || $1),
				(SELECT COUNT(*) FROM events WHERE creator_user_id IN (SELECT id FROM users WHERE email LIKE '%@' || $1)),
				(SELECT COUNT(*) FROM teams WHERE owner_user_id IN (SELECT id FROM users WHERE email LIKE '%@' || $1)),
				(SELECT COUNT(*) FROM support_tickets WHERE contact_email LIKE '%@' || $1),
				(SELECT COUNT(*) FROM tournaments),
				(SELECT COUNT(*) FROM tournament_matches)
		`, DemoEmailDomain).Scan(&counts[0], &counts[1], &counts[2], &counts[3], &counts[4], &counts[5]); err != nil {
			t.Fatalf("count demo rows: %v", err)
		}
		return counts
	}

	first, err := EnsureDemoData(ctx, pool, options)
	if err != nil {
		t.Fatalf("first EnsureDemoData() error = %v", err)
	}
	seeded := countDemoRows()
	if seeded[4] != first.Tournaments || seeded[5] != first.Matches {
		t.Fatalf("stored tournaments and matches = %v, want %d and %d", seeded[4:], first.Tournaments, first.Matches)
	}

	// Each status a visitor can browse, on a public event, with what its
	// bracket should hold: none before the start, the first round played
	// while in progress, every match played once complete.
	var untyped, rsvps int
	if err := pool.QueryRow(ctx, `
		SELECT
			(SELECT COUNT(*) FROM events e WHERE e.event_type = 'tournament'
				AND NOT EXISTS (SELECT 1 FROM tournaments t WHERE t.event_id = e.id)),
			(SELECT COUNT(*) FROM event_rsvps r JOIN tournaments t ON t.event_id = r.event_id)
	`).Scan(&untyped, &rsvps); err != nil {
		t.Fatalf("count untyped tournaments: %v", err)
	}
	if untyped != 0 || rsvps != 0 {
		t.Fatalf("tournament-type events without a tournament = %d, RSVPs on tournaments = %d; want none", untyped, rsvps)
	}
	rows, err := pool.Query(ctx, `
		SELECT t.status,
		       COUNT(m.id) FILTER (WHERE m.status = 'complete'),
		       COUNT(m.id) FILTER (WHERE m.status = 'upcoming'),
		       COUNT(m.id) FILTER (WHERE m.status = 'complete' AND m.winner_entry_id NOT IN (m.entry1_id, m.entry2_id)),
		       COUNT(m.id) FILTER (WHERE m.status = 'complete' AND m.next_match_id IS NOT NULL AND NOT EXISTS (
		           SELECT 1 FROM tournament_matches n WHERE n.id = m.next_match_id
		             AND m.winner_entry_id IN (n.entry1_id, n.entry2_id)))
		FROM tournaments t
		JOIN events e ON e.id = t.event_id AND e.visibility = 'public' AND e.deleted_at IS NULL
		LEFT JOIN tournament_matches m ON m.tournament_id = t.id
		GROUP BY t.id, t.status
	`)
	if err != nil {
		t.Fatalf("read seeded brackets: %v", err)
	}
	seen := map[string]bool{}
	for rows.Next() {
		var status string
		var complete, upcoming, strayWinners, unadvanced int
		if err := rows.Scan(&status, &complete, &upcoming, &strayWinners, &unadvanced); err != nil {
			t.Fatalf("scan seeded bracket: %v", err)
		}
		seen[status] = true
		valid := strayWinners == 0 && unadvanced == 0
		switch status {
		case "in_progress":
			valid = valid && complete > 0 && upcoming > 0
		case "completed":
			valid = valid && complete > 0 && upcoming == 0
		default:
			valid = valid && complete+upcoming == 0
		}
		if !valid {
			t.Fatalf("%s tournament has %d complete and %d upcoming matches, %d winners outside the match, %d not moved on",
				status, complete, upcoming, strayWinners, unadvanced)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read seeded brackets: %v", err)
	}
	for _, status := range []string{"registration_open", "in_progress", "completed"} {
		if !seen[status] {
			t.Fatalf("no public %s tournament among %v", status, seen)
		}
	}
	second, err := EnsureDemoData(ctx, pool, options)
	if err != nil {
		t.Fatalf("second EnsureDemoData() error = %v", err)
	}
	if second != first {
		t.Fatalf("second result = %+v, want %+v", second, first)
	}
	if got := countDemoRows(); got != seeded {
		t.Fatalf("rows after rerun = %v, want %v", got, seeded)
	}

	if err := ResetDemoData(ctx, pool); err != nil {
		t.Fatalf("ResetDemoData() error = %v", err)
	}
	if got := countDemoRows(); got != [6]int{} {
		t.Fatalf("rows after reset = %v, want none", got)
	}
}
