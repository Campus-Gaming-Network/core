package seed

import (
	"fmt"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/events"
	"github.com/brianvoe/gofakeit/v7"
)

var demoTournamentRules = []string{
	"Best of three until the final, which is best of five.",
	"Default settings. Check in 15 minutes before your match.",
	"No pauses except for disconnects. Report scores to an organizer.",
}

var demoTournamentPrizes = []string{"", "Gift cards for the top three.", "Trophy and jerseys for the winners."}

// seedDemoTournaments gives every tournament-type demo event its tournament:
// solo, single elimination, with registered entrants. A tournament whose event
// has started has a bracket: complete, or with the first round played and the
// rest to come. It returns the tournaments and matches it queued.
func seedDemoTournaments(w *demoWriter, seed uint64, now time.Time, demoEvents []demoEvent, users []demoUser, activeUsers []int) (int, int) {
	// A generator of its own leaves every other demo row as it was.
	generator := gofakeit.New(seed + 1)
	tournaments, matches, started := 0, 0, 0
	for index, event := range demoEvents {
		if !event.Tournament {
			continue
		}
		status := "registration_open"
		switch {
		case event.Cancelled:
			status = "cancelled"
		case event.StartsAt.After(now):
			if generator.IntN(3) == 0 {
				status = "draft"
			}
		case now.Before(event.EndsAt) || started%3 == 0:
			status = "in_progress"
			started++
		default:
			status = "completed"
			started++
		}

		tournamentID := demoID("tournament", index)
		exclude := append([]int{event.CreatorIndex}, event.Organizers...)
		entrants := demoDistinct(generator, activeUsers, 4+generator.IntN(13), exclude...)
		var entrantCap any
		if generator.IntN(2) == 0 {
			entrantCap = 16
		}
		w.queue(`
			INSERT INTO tournaments (
				id, event_id, game_id, entry_type, entrant_cap, format, rules, prizes, status, created_at
			)
			VALUES ($1::uuid, $2::uuid, $3::uuid, 'solo', $4, 'single_elimination', $5, $6, $7, $8)
			ON CONFLICT DO NOTHING
		`, tournamentID, event.ID, event.GameIDs[0], entrantCap, demoPick(generator, demoTournamentRules),
			demoPick(generator, demoTournamentPrizes), status, minTime(now, event.StartsAt).Add(-14*24*time.Hour))
		tournaments++

		bracket := status == "in_progress" || status == "completed"
		entryIDs := make([]string, len(entrants))
		for position, userIndex := range entrants {
			entryIDs[position] = demoID("tournament-entry", index*100+position)
			var seedNumber any
			if bracket {
				seedNumber = position + 1
			}
			w.queue(`
				INSERT INTO tournament_entries (
					id, tournament_id, user_id, registered_by_user_id, status, seed, registered_at
				)
				VALUES ($1::uuid, $2::uuid, $3::uuid, $3::uuid, 'registered', $4, $5)
				ON CONFLICT DO NOTHING
			`, entryIDs[position], tournamentID, users[userIndex].ID, seedNumber,
				minTime(now, event.StartsAt).Add(-time.Duration(1+generator.IntN(240))*time.Hour))
		}
		if bracket {
			matches += seedDemoBracket(w, generator, index, tournamentID, event.StartsAt, entryIDs, status == "completed")
		}
	}
	return tournaments, matches
}

// seedDemoBracket stores the bracket the API would generate for the entries,
// in seed order, with results: every match when complete, otherwise the first
// round only. Each result moves its winner on, as recording it does.
func seedDemoBracket(w *demoWriter, generator *gofakeit.Faker, tournamentIndex int, tournamentID string, startsAt time.Time, entryIDs []string, complete bool) int {
	plan, err := events.PlanSingleElimination(len(entryIDs))
	if err != nil {
		w.err = fmt.Errorf("plan demo bracket: %w", err)
		return 0
	}
	type slot = [2]int
	seeds := make(map[slot][2]int, len(plan))
	for _, match := range plan {
		seeds[slot{match.Round, match.Position}] = match.Seeds
	}

	type stored struct {
		match          events.PlannedMatch
		seeds          [2]int
		scores         [2]any
		winner, status string
	}
	results := make([]stored, len(plan))
	for index, match := range plan {
		current := stored{match: match, seeds: seeds[slot{match.Round, match.Position}], status: "upcoming"}
		played := current.seeds[0] > 0 && current.seeds[1] > 0 && (complete || match.Round == 1)
		if played {
			// The higher seed usually wins; best of three.
			winner, loser := 0, 1
			if generator.IntN(10) < 3 {
				winner, loser = 1, 0
			}
			current.scores[winner], current.scores[loser] = 2, generator.IntN(2)
			current.winner = entryIDs[current.seeds[winner]-1]
			current.status = "complete"
			if match.NextPosition > 0 {
				next := slot{match.Round + 1, match.NextPosition}
				advanced := seeds[next]
				advanced[match.NextSlot-1] = current.seeds[winner]
				seeds[next] = advanced
			}
		}
		results[index] = current
	}

	// Later rounds go in first, so each match can name the one its winner
	// moves to.
	ids := make(map[slot]string, len(plan))
	for index := len(results) - 1; index >= 0; index-- {
		current := results[index]
		match := current.match
		id := demoID("tournament-match", tournamentIndex*1000+index)
		ids[slot{match.Round, match.Position}] = id
		var entries, seedNumbers [2]any
		for side, seedNumber := range current.seeds {
			if seedNumber > 0 {
				entries[side], seedNumbers[side] = entryIDs[seedNumber-1], seedNumber
			}
		}
		var next, nextSlot any
		if match.NextPosition > 0 {
			next, nextSlot = ids[slot{match.Round + 1, match.NextPosition}], match.NextSlot
		}
		var winner any
		if current.winner != "" {
			winner = current.winner
		}
		w.queue(`
			INSERT INTO tournament_matches (
				id, tournament_id, round, position, entry1_id, entry2_id, seed1, seed2,
				next_match_id, next_slot, scheduled_at, status, score1, score2, winner_entry_id
			)
			VALUES (
				$1::uuid, $2::uuid, $3, $4, $5::uuid, $6::uuid, $7, $8,
				$9::uuid, $10, $11, $12, $13, $14, $15::uuid
			)
			ON CONFLICT DO NOTHING
		`, id, tournamentID, match.Round, match.Position, entries[0], entries[1], seedNumbers[0], seedNumbers[1],
			next, nextSlot, startsAt.Add(time.Duration(match.Round-1)*45*time.Minute), current.status,
			current.scores[0], current.scores[1], winner)
	}
	return len(plan)
}
