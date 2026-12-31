package events

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
)

// ListEntries returns the registered entries of the tournament on the event
// with slug in seed order and, for its organizers only, the pending requests
// in request order. A draft is not found for anyone but the organizers.
func (r *PostgresRepository) ListEntries(ctx context.Context, slug string, userID string) ([]TournamentEntry, []TournamentEntry, error) {
	var tournamentID, status string
	var organizer bool
	err := r.pool.QueryRow(ctx, `
		SELECT t.id::text, t.status, `+editableBy("NULLIF($2, '')")+`
		FROM events e
		JOIN tournaments t ON t.event_id = e.id
		WHERE e.slug = $1 AND e.deleted_at IS NULL
	`, strings.TrimSpace(slug), strings.TrimSpace(userID)).Scan(&tournamentID, &status, &organizer)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && status == TournamentDraft && !organizer) {
		return nil, nil, ErrTournamentNotFound
	}
	if err != nil {
		return nil, nil, fmt.Errorf("load tournament: %w", err)
	}
	status = EntryRegistered
	if organizer {
		status = ""
	}
	active, err := listEntries(ctx, r.pool, tournamentID, "", status)
	if err != nil {
		return nil, nil, err
	}
	entries := []TournamentEntry{}
	var requests []TournamentEntry
	if organizer {
		requests = []TournamentEntry{}
	}
	for _, entry := range active {
		if entry.Status == EntryPending {
			requests = append(requests, entry)
		} else {
			entries = append(entries, entry)
		}
	}
	return entries, requests, nil
}

// ViewerEntry returns the user's own entry in the tournament on the event
// with slug, or nil when they have none.
func (r *PostgresRepository) ViewerEntry(ctx context.Context, slug string, userID string) (*ViewerEntry, error) {
	var entry ViewerEntry
	var teamID, teamName, teamSlug sql.NullString
	err := r.pool.QueryRow(ctx, `
		SELECT te.id::text, te.status, tm.id::text, tm.name, tm.slug, tm.hidden_at IS NOT NULL,
		       COALESCE(te.user_id = $2::uuid, FALSE) OR EXISTS (
		           SELECT 1 FROM team_members m
		           WHERE m.team_id = te.team_id AND m.user_id = $2::uuid
		             AND m.deleted_at IS NULL AND m.role IN ('owner', 'captain'))
		FROM events e
		JOIN tournaments t ON t.event_id = e.id
		JOIN tournament_entries te ON te.tournament_id = t.id AND `+activeEntry+`
		LEFT JOIN teams tm ON tm.id = te.team_id
		WHERE e.slug = $1 AND e.deleted_at IS NULL
		  AND `+entryOf("$2")+`
		ORDER BY te.registered_at, te.id
		LIMIT 1
	`, strings.TrimSpace(slug), strings.TrimSpace(userID)).Scan(&entry.ID, &entry.Status, &teamID, &teamName, &teamSlug, &entry.TeamRemoved, &entry.CanManage)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("load viewer entry: %w", err)
	}
	if teamID.Valid && !entry.TeamRemoved {
		entry.Team = &TeamSummary{ID: teamID.String, Name: teamName.String, Slug: teamSlug.String}
	}
	return &entry, nil
}

// entryOf is the SQL condition for a tournament entry te that is the user's
// own: theirs alone, one whose roster they are on, or one for a team they own
// or captain. userParameter is the placeholder holding the user ID.
func entryOf(userParameter string) string {
	return `(te.user_id = ` + userParameter + `::uuid
		       OR EXISTS (SELECT 1 FROM tournament_entry_players p WHERE p.entry_id = te.id AND p.user_id = ` + userParameter + `::uuid)
		       OR EXISTS (SELECT 1 FROM team_members m
		                  WHERE m.team_id = te.team_id AND m.user_id = ` + userParameter + `::uuid
		                    AND m.deleted_at IS NULL AND m.role IN ('owner', 'captain')))`
}

// ListUpcomingEntries returns the events that have not ended whose tournament
// the user has entered or asked to join, soonest first. A cancelled
// tournament is left out.
func (r *PostgresRepository) ListUpcomingEntries(ctx context.Context, userID string, limit int) ([]Event, error) {
	return r.listUpcomingForUser(ctx, userID, limit, `EXISTS (
			SELECT 1
			FROM tournaments t
			JOIN tournament_entries te ON te.tournament_id = t.id AND `+activeEntry+`
			WHERE t.event_id = e.id
			  AND t.status <> 'cancelled'
			  AND `+entryOf("$1")+`
		)`, "upcoming tournament entries")
}

// SetViewerEntryStatuses sets ViewerEntryStatus on each of the events whose
// tournament the user has entered or asked to join. Someone with several
// entries, such as the captain of two teams, is registered if any entry is.
func (r *PostgresRepository) SetViewerEntryStatuses(ctx context.Context, userID string, events []Event) error {
	if len(events) == 0 {
		return nil
	}
	ids := make([]string, 0, len(events))
	for _, event := range events {
		ids = append(ids, event.ID)
	}
	rows, err := r.pool.Query(ctx, `
		SELECT t.event_id::text, bool_or(te.status = 'registered')
		FROM tournaments t
		JOIN tournament_entries te ON te.tournament_id = t.id AND `+activeEntry+`
		WHERE t.event_id = ANY($1::uuid[])
		  AND t.status <> 'cancelled'
		  AND `+entryOf("$2")+`
		GROUP BY t.event_id
	`, ids, strings.TrimSpace(userID))
	if err != nil {
		return fmt.Errorf("list viewer entry statuses: %w", err)
	}
	defer rows.Close()
	statuses := make(map[string]string, len(events))
	for rows.Next() {
		var eventID string
		var registered bool
		if err := rows.Scan(&eventID, &registered); err != nil {
			return fmt.Errorf("scan viewer entry status: %w", err)
		}
		statuses[eventID] = EntryPending
		if registered {
			statuses[eventID] = EntryRegistered
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("iterate viewer entry statuses: %w", err)
	}
	for index := range events {
		events[index].ViewerEntryStatus = statuses[events[index].ID]
	}
	return nil
}

// RegistrationTeams returns the live teams the user owns or captains, by
// name, with their active members and whether each is already entered in
// the tournament on the event with slug.
func (r *PostgresRepository) RegistrationTeams(ctx context.Context, slug string, userID string) ([]RegistrationTeam, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT tm.id::text, tm.name, tm.slug,
		       EXISTS (SELECT 1 FROM tournament_entries te
		               JOIN tournaments t ON t.id = te.tournament_id
		               JOIN events e ON e.id = t.event_id
		               WHERE te.team_id = tm.id AND `+activeEntry+` AND e.slug = $2),
		       COALESCE((
		           SELECT array_agg(u.public_id ORDER BY lower(u.name), u.public_id)
		           FROM team_members m JOIN users u ON u.id = m.user_id
		           WHERE m.team_id = tm.id AND m.deleted_at IS NULL
		             AND u.deleted_at IS NULL AND u.account_status = 'active'), '{}'),
		       COALESCE((
		           SELECT array_agg(u.name ORDER BY lower(u.name), u.public_id)
		           FROM team_members m JOIN users u ON u.id = m.user_id
		           WHERE m.team_id = tm.id AND m.deleted_at IS NULL
		             AND u.deleted_at IS NULL AND u.account_status = 'active'), '{}')
		FROM teams tm
		JOIN team_members me ON me.team_id = tm.id AND me.user_id = $1::uuid
		     AND me.deleted_at IS NULL AND me.role IN ('owner', 'captain')
		WHERE tm.deleted_at IS NULL
		ORDER BY lower(tm.name), tm.id
	`, strings.TrimSpace(userID), strings.TrimSpace(slug))
	if err != nil {
		return nil, fmt.Errorf("list registration teams: %w", err)
	}
	defer rows.Close()
	teams := []RegistrationTeam{}
	for rows.Next() {
		var team RegistrationTeam
		var ids, names []string
		if err := rows.Scan(&team.ID, &team.Name, &team.Slug, &team.Entered, &ids, &names); err != nil {
			return nil, fmt.Errorf("scan registration team: %w", err)
		}
		team.Members = make([]EntryPlayer, len(ids))
		for index := range ids {
			team.Members[index] = EntryPlayer{PublicID: ids[index], Name: names[index]}
		}
		teams = append(teams, team)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate registration teams: %w", err)
	}
	return teams, nil
}

func loadEntry(ctx context.Context, tx pgx.Tx, tournamentID string, entryID string) (TournamentEntry, error) {
	entries, err := listEntries(ctx, tx, tournamentID, entryID, "")
	if err != nil {
		return TournamentEntry{}, err
	}
	if len(entries) != 1 {
		return TournamentEntry{}, ErrEntryNotFound
	}
	return entries[0], nil
}

type entryQuerier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

// listEntries returns the active entries of a tournament with status, in
// seed order (request order for pending ones), or only the entry onlyEntryID
// when it is set. A registered entry's seed is its place in that order.
func listEntries(ctx context.Context, querier entryQuerier, tournamentID string, onlyEntryID string, status string) ([]TournamentEntry, error) {
	rows, err := querier.Query(ctx, `
		WITH ordered AS (
		    SELECT te.*, row_number() OVER (
		        PARTITION BY te.status ORDER BY te.seed NULLS LAST, te.registered_at, te.id)::int AS place
		    FROM tournament_entries te
		    WHERE te.tournament_id = $1::uuid AND `+activeEntry+`
		)
		SELECT o.id::text, o.status, o.place, o.registered_at,
		       u.public_id, u.name, tm.id::text, tm.name, tm.slug, tm.hidden_at IS NOT NULL,
		       COALESCE((SELECT array_agg(pu.public_id ORDER BY lower(pu.name), pu.public_id)
		                 FROM tournament_entry_players p JOIN users pu ON pu.id = p.user_id
		                 WHERE p.entry_id = o.id), '{}'),
		       COALESCE((SELECT array_agg(pu.name ORDER BY lower(pu.name), pu.public_id)
		                 FROM tournament_entry_players p JOIN users pu ON pu.id = p.user_id
		                 WHERE p.entry_id = o.id), '{}')
		FROM ordered o
		LEFT JOIN users u ON u.id = o.user_id
		LEFT JOIN teams tm ON tm.id = o.team_id
		WHERE ($2 = '' OR o.id::text = $2) AND ($3 = '' OR o.status = $3)
		ORDER BY o.place
	`, tournamentID, onlyEntryID, status)
	if err != nil {
		return nil, fmt.Errorf("list tournament entries: %w", err)
	}
	defer rows.Close()
	entries := []TournamentEntry{}
	for rows.Next() {
		var entry TournamentEntry
		var playerID, playerName, teamID, teamName, teamSlug sql.NullString
		var rosterIDs, rosterNames []string
		var place int
		if err := rows.Scan(&entry.ID, &entry.Status, &place, &entry.RegisteredAt, &playerID, &playerName,
			&teamID, &teamName, &teamSlug, &entry.TeamRemoved, &rosterIDs, &rosterNames); err != nil {
			return nil, fmt.Errorf("scan tournament entry: %w", err)
		}
		if entry.Status == EntryRegistered {
			entry.Seed = place
		}
		if playerID.Valid {
			entry.Player = &EntryPlayer{PublicID: playerID.String, Name: playerName.String}
		}
		if teamID.Valid {
			if !entry.TeamRemoved {
				entry.Team = &TeamSummary{ID: teamID.String, Name: teamName.String, Slug: teamSlug.String}
			}
			entry.Roster = make([]EntryPlayer, len(rosterIDs))
			for index := range rosterIDs {
				entry.Roster[index] = EntryPlayer{PublicID: rosterIDs[index], Name: rosterNames[index]}
			}
		}
		entries = append(entries, entry)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate tournament entries: %w", err)
	}
	return entries, nil
}

// ForSignedOut removes what only signed-in viewers see: a solo entrant's name
// and a team's roster.
func (e TournamentEntry) ForSignedOut() TournamentEntry {
	e.Player = nil
	e.Roster = nil
	return e
}

type entryCounts struct {
	Registered int
	Pending    int
}
