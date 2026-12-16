package events

import (
	"context"
	"errors"
	"fmt"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/notifications"
	"github.com/jackc/pgx/v5"
)

// DecideEntry approves or declines a pending request for an organizer until
// the tournament starts, even after registration closes. Approving takes a
// spot, so it stops at the cap, and puts the entry at the end of the seed
// order. The requester is told either way; a declined one may ask again.
func (r *PostgresRepository) DecideEntry(ctx context.Context, slug string, userID string, entryID string, approve bool) (TournamentEntry, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return TournamentEntry{}, fmt.Errorf("begin entry decision: %w", err)
	}
	defer tx.Rollback(ctx)

	tournament, err := lockEntryTournament(ctx, tx, slug, userID)
	if err != nil {
		return TournamentEntry{}, err
	}
	if !tournament.Organizer {
		return TournamentEntry{}, ErrOrganizerRequired
	}
	if tournament.Status != TournamentRegistrationOpen {
		return TournamentEntry{}, ErrTournamentStarted
	}
	// Any entry of the tournament is found, so deciding one that was already
	// decided or withdrawn says so instead of reading as missing.
	var status string
	err = tx.QueryRow(ctx, `
		SELECT status FROM tournament_entries
		WHERE id::text = $2 AND tournament_id = $1::uuid
		FOR UPDATE
	`, tournament.ID, entryID).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return TournamentEntry{}, ErrEntryNotFound
	}
	if err != nil {
		return TournamentEntry{}, fmt.Errorf("lock tournament request: %w", err)
	}
	if status != EntryPending {
		return TournamentEntry{}, ErrEntryNotPending
	}
	recipients, err := entryRecipients(ctx, tx, entryID)
	if err != nil {
		return TournamentEntry{}, err
	}
	if !approve {
		if err := declineEntries(ctx, tx, tournament.ID, entryID); err != nil {
			return TournamentEntry{}, err
		}
		if err := writeEntryActivity(ctx, tx, tournament.EventID, userID, ActionEntryDeclined, entryID); err != nil {
			return TournamentEntry{}, err
		}
		if err := notifyEntrants(ctx, tx, tournament.EventID, recipients, notifications.TypeTournamentEntryDeclined,
			"Tournament request declined", "An organizer declined your request to join %s."); err != nil {
			return TournamentEntry{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			return TournamentEntry{}, fmt.Errorf("commit entry decline: %w", err)
		}
		return TournamentEntry{ID: entryID, Status: EntryDeclined}, nil
	}
	if tournament.Cap.Valid && tournament.EntryCount >= int(tournament.Cap.Int32) {
		return TournamentEntry{}, ErrTournamentFull
	}
	if _, err := tx.Exec(ctx, `
		UPDATE tournament_entries SET status = 'registered', registered_at = NOW(), seed = NULL
		WHERE id = $1::uuid
	`, entryID); err != nil {
		return TournamentEntry{}, fmt.Errorf("approve tournament entry: %w", err)
	}
	if err := writeEntryActivity(ctx, tx, tournament.EventID, userID, ActionEntryApproved, entryID); err != nil {
		return TournamentEntry{}, err
	}
	if err := notifyEntrants(ctx, tx, tournament.EventID, recipients, notifications.TypeTournamentEntryApproved,
		"Tournament request approved", "You're in %s. An organizer approved your request."); err != nil {
		return TournamentEntry{}, err
	}
	approved, err := loadEntry(ctx, tx, tournament.ID, entryID)
	if err != nil {
		return TournamentEntry{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return TournamentEntry{}, fmt.Errorf("commit entry approval: %w", err)
	}
	return approved, nil
}

// declineEntries declines the pending request entryID of the tournament, or
// every pending request when entryID is empty, and clears their rosters.
func declineEntries(ctx context.Context, tx pgx.Tx, tournamentID string, entryID string) error {
	if _, err := tx.Exec(ctx, `
		WITH declined AS (
		    UPDATE tournament_entries SET status = 'declined'
		    WHERE tournament_id = $1::uuid AND status = 'pending' AND ($2 = '' OR id::text = $2)
		    RETURNING id
		)
		DELETE FROM tournament_entry_players WHERE entry_id IN (SELECT id FROM declined)
	`, tournamentID, entryID); err != nil {
		return fmt.Errorf("decline tournament requests: %w", err)
	}
	return nil
}

// entryRecipients returns who hears about a change to an entry: the solo
// player, or the roster and the team's owner and captains.
func entryRecipients(ctx context.Context, tx pgx.Tx, entryIDs ...string) ([]string, error) {
	rows, err := tx.Query(ctx, `
		SELECT DISTINCT u.id::text
		FROM users u
		WHERE u.deleted_at IS NULL AND u.account_status = 'active'
		  AND (u.id IN (SELECT user_id FROM tournament_entries WHERE id::text = ANY($1))
		       OR u.id IN (SELECT user_id FROM tournament_entry_players WHERE entry_id::text = ANY($1))
		       OR u.id IN (SELECT m.user_id FROM team_members m
		                   JOIN tournament_entries te ON te.team_id = m.team_id
		                   WHERE te.id::text = ANY($1) AND m.deleted_at IS NULL AND m.role IN ('owner', 'captain')))
		ORDER BY 1
	`, entryIDs)
	if err != nil {
		return nil, fmt.Errorf("list entry recipients: %w", err)
	}
	recipients, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, fmt.Errorf("scan entry recipients: %w", err)
	}
	return recipients, nil
}

// notifyEntrants leaves each recipient a notice about the event's
// tournament; body names the event's title with %s.
func notifyEntrants(ctx context.Context, tx pgx.Tx, eventID string, recipients []string, kind string, title string, body string) error {
	if len(recipients) == 0 {
		return nil
	}
	var eventTitle string
	if err := tx.QueryRow(ctx, `SELECT title FROM events WHERE id = $1::uuid`, eventID).Scan(&eventTitle); err != nil {
		return fmt.Errorf("load event title: %w", err)
	}
	inputs := make([]notifications.Input, 0, len(recipients))
	for _, recipient := range recipients {
		inputs = append(inputs, notifications.Input{
			UserID:  recipient,
			Type:    kind,
			Title:   title,
			Body:    fmt.Sprintf(body, eventTitle),
			EventID: eventID,
		})
	}
	return notifications.Insert(ctx, tx, inputs...)
}

// notifyOrganizersOfRequest tells the event's organizers (its creator,
// co-organizers, and on a club-hosted event the club's owners and editors),
// other than the requester, about a new request to join its tournament.
func notifyOrganizersOfRequest(ctx context.Context, tx pgx.Tx, eventID string, requesterID string) error {
	rows, err := tx.Query(ctx, `
		SELECT u.id::text
		FROM users u
		JOIN events e ON e.id = $1::uuid
		WHERE u.id <> $2::uuid AND u.deleted_at IS NULL AND u.account_status = 'active'
		  AND `+editableBy("u.id::text")+`
		ORDER BY 1
	`, eventID, requesterID)
	if err != nil {
		return fmt.Errorf("list event organizers: %w", err)
	}
	organizers, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return fmt.Errorf("scan event organizers: %w", err)
	}
	return notifyEntrants(ctx, tx, eventID, organizers, notifications.TypeTournamentEntryRequested,
		"New tournament request", "Someone asked to join %s. Approve or decline it in the tournament's settings.")
}
