package events

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/notifications"
	"github.com/jackc/pgx/v5"
)

// Tournament entry status values. In approval mode an entry starts pending
// and an organizer approves (registered) or declines it.
const (
	EntryRegistered = "registered"
	EntryPending    = "pending"
	EntryWithdrawn  = "withdrawn"
	EntryDeclined   = "declined"
	EntryRemoved    = "removed"
)

// activeEntry is the SQL condition on te.status for an entry that counts as
// its entrant's one entry: registered, or a pending request.
const activeEntry = `te.status IN ('registered', 'pending')`

// Errors returned by tournament registration.
var (
	ErrRegistrationClosed = apperror.New(apperror.KindConflict, "tournament_registration_closed", "tournament registration is not open")
	ErrTournamentFull     = apperror.New(apperror.KindConflict, "tournament_full", "the tournament is full")
	// ErrAlreadyEntered reports a person or team that already has an active
	// entry in the tournament.
	ErrAlreadyEntered = apperror.New(apperror.KindConflict, "tournament_already_entered", "already entered in this tournament")
	// ErrAlreadyRequested reports a person or team whose request to join is
	// still waiting for an organizer.
	ErrAlreadyRequested = apperror.New(apperror.KindConflict, "tournament_already_requested", "a request to join is already waiting")
	// ErrEntryRemoved reports an entrant an organizer removed, who cannot
	// register again.
	ErrEntryRemoved = apperror.New(apperror.KindConflict, "tournament_entry_removed", "an organizer removed this entry from the tournament")
	// ErrPlayerEntered reports a roster player who is already in another
	// entry of the tournament.
	ErrPlayerEntered = apperror.New(apperror.KindConflict, "tournament_player_already_entered", "a roster player is already in another entry")
	// ErrRosterInvalid reports a roster of the wrong size, with repeats, or
	// with someone who is not an active member of the team.
	ErrRosterInvalid = apperror.New(apperror.KindUnprocessable, "invalid_tournament_roster", "the roster must be the team's members, from the team size up to the team size plus substitutes")
	// ErrEntryType reports a team registering for a solo tournament, or a
	// person registering alone for a team one.
	ErrEntryType = apperror.New(apperror.KindUnprocessable, "tournament_entry_type_mismatch", "the tournament takes the other kind of entry")
	// ErrEntryTeamNotAllowed reports a team that does not exist or that the
	// user does not own or captain.
	ErrEntryTeamNotAllowed = apperror.New(apperror.KindUnprocessable, "tournament_team_not_allowed", "the team must be one you own or captain")
	// ErrEntryManagerRequired reports a change to an entry by someone who is
	// neither its entrant nor, for removal, an organizer.
	ErrEntryManagerRequired = apperror.New(apperror.KindAuthorization, "not_tournament_entrant", "only the entrant can do this")
	ErrEntryNotFound        = apperror.New(apperror.KindNotFound, "tournament_entry_not_found", "tournament entry not found")
	// ErrTournamentStarted reports a change to entries once the tournament
	// has started.
	ErrTournamentStarted = apperror.New(apperror.KindConflict, "tournament_started", "entries are fixed once the tournament starts")
	// ErrEmailUnverified reports a registration from an account that has not
	// verified its email address.
	ErrEmailUnverified = apperror.New(apperror.KindAuthorization, "email_verification_required", "verify your email address first")
	// ErrTournamentHasEntries reports a move back to draft, or a change of
	// entry type, team size, or format, after someone has registered.
	ErrTournamentHasEntries = apperror.New(apperror.KindConflict, "tournament_has_entries", "the tournament already has entries")
	// ErrTournamentNeedsEntrants reports starting a tournament with fewer
	// than two entries.
	ErrTournamentNeedsEntrants = apperror.New(apperror.KindConflict, "tournament_needs_entrants", "a tournament needs two or more entries to start")
	// ErrEntryNotPending reports an approval or decline of an entry that is
	// not a pending request.
	ErrEntryNotPending = apperror.New(apperror.KindConflict, "tournament_entry_not_pending", "the entry is not a pending request")
	// ErrTournamentHasRequests reports switching registration back to open
	// while a request is pending.
	ErrTournamentHasRequests = apperror.New(apperror.KindConflict, "tournament_has_requests", "approve or decline the pending requests first")
)

// TournamentEntry is one active entry as the entrant list shows it, or a
// pending request as organizers see it. A signed-out viewer receives a solo
// entry without Player and a team entry without Roster.
type TournamentEntry struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	// Seed is a registered entry's place in seed order, from 1; a pending
	// request has none.
	Seed   int          `json:"seed,omitempty"`
	Player *EntryPlayer `json:"player,omitempty"`
	Team   *TeamSummary `json:"team,omitempty"`
	// TeamRemoved is set, without Team, for a team a site admin has hidden.
	TeamRemoved bool          `json:"team_removed,omitempty"`
	Roster      []EntryPlayer `json:"roster,omitempty"`
	// RegisteredAt is when the entry registered or was approved, or for a
	// pending request when it was requested.
	RegisteredAt time.Time `json:"registered_at"`
}

// EntryPlayer names a solo entrant or a roster player.
type EntryPlayer struct {
	PublicID string `json:"public_id"`
	Name     string `json:"name"`
}

// ViewerEntry is the signed-in viewer's own entry: theirs alone, one on whose
// roster they are, or one for a team they own or captain.
type ViewerEntry struct {
	ID string `json:"id"`
	// Status is registered, or pending for a request awaiting approval.
	Status string       `json:"status"`
	Team   *TeamSummary `json:"team,omitempty"`
	// TeamRemoved is set, without Team, for a team a site admin has hidden.
	TeamRemoved bool `json:"team_removed,omitempty"`
	// CanManage is set for the solo player and for the team's owner and
	// captains, who may change the roster and withdraw.
	CanManage bool `json:"can_manage"`
}

// RegistrationTeam is a team the viewer owns or captains, with the members a
// roster may pick from.
type RegistrationTeam struct {
	ID      string        `json:"id"`
	Name    string        `json:"name"`
	Slug    string        `json:"slug"`
	Entered bool          `json:"entered"`
	Members []EntryPlayer `json:"members"`
}

// RegisterInput registers UserID alone, or the team TeamSlug with Roster (the
// players' public IDs).
type RegisterInput struct {
	Slug     string
	UserID   string
	TeamSlug string
	Roster   []string
}

type entryTournament struct {
	EventID     string
	ID          string
	Status      string
	Mode        string
	EntryType   string
	TeamSize    int
	Substitutes int
	Cap         sql.NullInt32
	ClosesAt    time.Time
	EndsAt      time.Time
	Organizer   bool
	EntryCount  int
}

// lockEntryTournament locks the tournament on the live event with slug. A
// draft is not found for anyone but the event's organizers.
func lockEntryTournament(ctx context.Context, tx pgx.Tx, slug string, userID string) (entryTournament, error) {
	var tournament entryTournament
	var teamSize sql.NullInt32
	err := tx.QueryRow(ctx, `
		SELECT e.id::text, t.id::text, t.status, t.registration_mode, t.entry_type, t.team_size, t.substitutes, t.entrant_cap,
		       COALESCE(LEAST(t.registration_closes_at, e.starts_at), e.starts_at), e.ends_at,
		       `+editableBy("$2")+`,
		       (SELECT COUNT(*) FROM tournament_entries te WHERE te.tournament_id = t.id AND te.status = 'registered')::int
		FROM events e
		JOIN tournaments t ON t.event_id = e.id
		WHERE e.slug = $1 AND e.deleted_at IS NULL
		FOR UPDATE OF t
	`, strings.TrimSpace(slug), strings.TrimSpace(userID)).Scan(
		&tournament.EventID, &tournament.ID, &tournament.Status, &tournament.Mode, &tournament.EntryType, &teamSize,
		&tournament.Substitutes, &tournament.Cap, &tournament.ClosesAt, &tournament.EndsAt, &tournament.Organizer, &tournament.EntryCount)
	if errors.Is(err, pgx.ErrNoRows) {
		return entryTournament{}, ErrTournamentNotFound
	}
	if err != nil {
		return entryTournament{}, fmt.Errorf("lock tournament: %w", err)
	}
	if tournament.Status == TournamentDraft && !tournament.Organizer {
		return entryTournament{}, ErrTournamentNotFound
	}
	tournament.TeamSize = int(teamSize.Int32)
	return tournament, nil
}

// Register enters the user, or a team they own or captain, in the tournament
// on the event with slug while registration is open. In approval mode the
// entry is a pending request, and the event's organizers are told about it.
// A withdrawn or declined entrant registering again keeps its entry and goes
// to the end of the order.
func (r *PostgresRepository) Register(ctx context.Context, input RegisterInput) (TournamentEntry, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return TournamentEntry{}, fmt.Errorf("begin tournament registration: %w", err)
	}
	defer tx.Rollback(ctx)

	tournament, err := lockEntryTournament(ctx, tx, input.Slug, input.UserID)
	if err != nil {
		return TournamentEntry{}, err
	}
	if tournament.Status != TournamentRegistrationOpen || !r.now().Before(tournament.ClosesAt) {
		return TournamentEntry{}, ErrRegistrationClosed
	}
	var verified bool
	if err := tx.QueryRow(ctx, `
		SELECT email_verified_at IS NOT NULL FROM users
		WHERE id = $1::uuid AND deleted_at IS NULL AND account_status = 'active'
	`, input.UserID).Scan(&verified); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return TournamentEntry{}, fmt.Errorf("check registering account: %w", err)
	}
	if !verified {
		return TournamentEntry{}, ErrEmailUnverified
	}
	if tournament.Cap.Valid && tournament.EntryCount >= int(tournament.Cap.Int32) {
		return TournamentEntry{}, ErrTournamentFull
	}
	team := strings.TrimSpace(input.TeamSlug) != ""
	if team != (tournament.EntryType == EntryTeam) {
		return TournamentEntry{}, ErrEntryType
	}

	var entrantColumn, entrantID string
	if team {
		var manager bool
		err := tx.QueryRow(ctx, `
			SELECT t.id::text, EXISTS (
			    SELECT 1 FROM team_members m
			    WHERE m.team_id = t.id AND m.user_id = $2::uuid
			      AND m.deleted_at IS NULL AND m.role IN ('owner', 'captain'))
			FROM teams t
			WHERE t.slug = $1 AND t.deleted_at IS NULL
		`, strings.TrimSpace(input.TeamSlug), input.UserID).Scan(&entrantID, &manager)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && !manager) {
			return TournamentEntry{}, ErrEntryTeamNotAllowed
		}
		if err != nil {
			return TournamentEntry{}, fmt.Errorf("check entry team: %w", err)
		}
		entrantColumn = "team_id"
	} else {
		entrantColumn, entrantID = "user_id", input.UserID
		if active, err := personEntered(ctx, tx, tournament.ID, []string{input.UserID}, ""); err != nil {
			return TournamentEntry{}, err
		} else if active {
			var requested bool
			if err := tx.QueryRow(ctx, `
				SELECT EXISTS (
				    SELECT 1 FROM tournament_entries
				    WHERE tournament_id = $1::uuid AND user_id = $2::uuid AND status = 'pending')
			`, tournament.ID, input.UserID).Scan(&requested); err != nil {
				return TournamentEntry{}, fmt.Errorf("check pending request: %w", err)
			}
			if requested {
				return TournamentEntry{}, ErrAlreadyRequested
			}
			return TournamentEntry{}, ErrAlreadyEntered
		}
	}

	newStatus := EntryRegistered
	if tournament.Mode == RegistrationApproval {
		newStatus = EntryPending
	}
	var entryID, status string
	err = tx.QueryRow(ctx, `
		SELECT id::text, status FROM tournament_entries
		WHERE tournament_id = $1::uuid AND `+entrantColumn+` = $2::uuid
	`, tournament.ID, entrantID).Scan(&entryID, &status)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		if err := tx.QueryRow(ctx, `
			INSERT INTO tournament_entries (tournament_id, `+entrantColumn+`, registered_by_user_id, status)
			VALUES ($1::uuid, $2::uuid, $3::uuid, $4)
			RETURNING id::text
		`, tournament.ID, entrantID, input.UserID, newStatus).Scan(&entryID); err != nil {
			return TournamentEntry{}, fmt.Errorf("insert tournament entry: %w", err)
		}
	case err != nil:
		return TournamentEntry{}, fmt.Errorf("load tournament entry: %w", err)
	case status == EntryPending:
		return TournamentEntry{}, ErrAlreadyRequested
	case status == EntryRegistered:
		return TournamentEntry{}, ErrAlreadyEntered
	case status == EntryRemoved:
		return TournamentEntry{}, ErrEntryRemoved
	default:
		if _, err := tx.Exec(ctx, `
			UPDATE tournament_entries
			SET status = $3, registered_at = NOW(), registered_by_user_id = $2::uuid, seed = NULL
			WHERE id = $1::uuid
		`, entryID, input.UserID, newStatus); err != nil {
			return TournamentEntry{}, fmt.Errorf("reregister tournament entry: %w", err)
		}
	}
	if team {
		if err := setRoster(ctx, tx, tournament, entryID, entrantID, input.Roster); err != nil {
			return TournamentEntry{}, err
		}
	}
	action := ActionEntryRegistered
	if newStatus == EntryPending {
		action = ActionEntryRequested
		if err := notifyOrganizersOfRequest(ctx, tx, tournament.EventID, input.UserID); err != nil {
			return TournamentEntry{}, err
		}
	}
	if err := writeEntryActivity(ctx, tx, tournament.EventID, input.UserID, action, entryID); err != nil {
		return TournamentEntry{}, err
	}

	entry, err := loadEntry(ctx, tx, tournament.ID, entryID)
	if err != nil {
		return TournamentEntry{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return TournamentEntry{}, fmt.Errorf("commit tournament registration: %w", err)
	}
	return entry, nil
}

// UpdateRoster replaces the roster of a team entry for the team's owner or a
// captain until the tournament starts.
func (r *PostgresRepository) UpdateRoster(ctx context.Context, slug string, userID string, entryID string, roster []string) (TournamentEntry, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return TournamentEntry{}, fmt.Errorf("begin roster update: %w", err)
	}
	defer tx.Rollback(ctx)

	tournament, err := lockEntryTournament(ctx, tx, slug, userID)
	if err != nil {
		return TournamentEntry{}, err
	}
	entry, err := lockEntry(ctx, tx, tournament.ID, entryID, userID)
	if err != nil {
		return TournamentEntry{}, err
	}
	if entry.teamID == "" {
		return TournamentEntry{}, ErrEntryType
	}
	if !entry.manager {
		return TournamentEntry{}, ErrEntryManagerRequired
	}
	if tournament.Status != TournamentRegistrationOpen {
		return TournamentEntry{}, ErrTournamentStarted
	}
	if err := setRoster(ctx, tx, tournament, entryID, entry.teamID, roster); err != nil {
		return TournamentEntry{}, err
	}
	updated, err := loadEntry(ctx, tx, tournament.ID, entryID)
	if err != nil {
		return TournamentEntry{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return TournamentEntry{}, fmt.Errorf("commit roster update: %w", err)
	}
	return updated, nil
}

// DeleteEntry withdraws an entry for its entrant, or removes it for an
// organizer, until the tournament starts. A removed entrant is told so and
// cannot register again.
func (r *PostgresRepository) DeleteEntry(ctx context.Context, slug string, userID string, entryID string) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin entry delete: %w", err)
	}
	defer tx.Rollback(ctx)

	tournament, err := lockEntryTournament(ctx, tx, slug, userID)
	if err != nil {
		return err
	}
	entry, err := lockEntry(ctx, tx, tournament.ID, entryID, userID)
	if err != nil {
		return err
	}
	if !entry.manager && !tournament.Organizer {
		return ErrEntryManagerRequired
	}
	if tournament.Status != TournamentRegistrationOpen {
		return ErrTournamentStarted
	}
	status := EntryWithdrawn
	if !entry.manager {
		status = EntryRemoved
	}

	var recipients []string
	if status == EntryRemoved {
		if recipients, err = entryRecipients(ctx, tx, entryID); err != nil {
			return err
		}
	}

	if _, err := tx.Exec(ctx, `UPDATE tournament_entries SET status = $2 WHERE id = $1::uuid`, entryID, status); err != nil {
		return fmt.Errorf("delete tournament entry: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM tournament_entry_players WHERE entry_id = $1::uuid`, entryID); err != nil {
		return fmt.Errorf("clear tournament roster: %w", err)
	}
	if err := notifyEntrants(ctx, tx, tournament.EventID, recipients, notifications.TypeTournamentEntryRemoved,
		"Tournament entry removed", "An organizer removed your entry from %s."); err != nil {
		return err
	}
	action := ActionEntryWithdrawn
	if status == EntryRemoved {
		action = ActionEntryRemoved
	}
	if err := writeEntryActivity(ctx, tx, tournament.EventID, userID, action, entryID); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit entry delete: %w", err)
	}
	return nil
}

type lockedEntry struct {
	status  string
	teamID  string
	manager bool
}

func lockEntry(ctx context.Context, tx pgx.Tx, tournamentID string, entryID string, userID string) (lockedEntry, error) {
	var entry lockedEntry
	var teamID sql.NullString
	err := tx.QueryRow(ctx, `
		SELECT te.status, te.team_id::text,
		       COALESCE(te.user_id = $3::uuid, FALSE) OR EXISTS (
		           SELECT 1 FROM team_members m
		           WHERE m.team_id = te.team_id AND m.user_id = $3::uuid
		             AND m.deleted_at IS NULL AND m.role IN ('owner', 'captain'))
		FROM tournament_entries te
		WHERE te.id::text = $2 AND te.tournament_id = $1::uuid AND `+activeEntry+`
		FOR UPDATE
	`, tournamentID, entryID, userID).Scan(&entry.status, &teamID, &entry.manager)
	if errors.Is(err, pgx.ErrNoRows) {
		return lockedEntry{}, ErrEntryNotFound
	}
	if err != nil {
		return lockedEntry{}, fmt.Errorf("lock tournament entry: %w", err)
	}
	entry.teamID = teamID.String
	return entry, nil
}

// personEntered reports whether any of userIDs is in an active entry of the
// tournament other than exceptEntryID: alone, or on a roster.
func personEntered(ctx context.Context, tx pgx.Tx, tournamentID string, userIDs []string, exceptEntryID string) (bool, error) {
	var entered bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
		    SELECT 1 FROM tournament_entries te
		    WHERE te.tournament_id = $1::uuid AND `+activeEntry+` AND te.user_id::text = ANY($2)
		) OR EXISTS (
		    SELECT 1 FROM tournament_entry_players
		    WHERE tournament_id = $1::uuid AND user_id::text = ANY($2) AND entry_id::text <> $3
		)
	`, tournamentID, userIDs, exceptEntryID).Scan(&entered); err != nil {
		return false, fmt.Errorf("check entered players: %w", err)
	}
	return entered, nil
}

// setRoster replaces the roster of the team entry entryID with the players
// whose public IDs are given: active members of the team, from the team size
// up to the team size plus substitutes, in no other entry.
func setRoster(ctx context.Context, tx pgx.Tx, tournament entryTournament, entryID string, teamID string, publicIDs []string) error {
	roster := normalizeIDs(publicIDs)
	if len(roster) != len(publicIDs) || len(roster) < tournament.TeamSize || len(roster) > tournament.TeamSize+tournament.Substitutes {
		return ErrRosterInvalid
	}
	rows, err := tx.Query(ctx, `
		SELECT u.id::text
		FROM users u
		JOIN team_members m ON m.user_id = u.id AND m.team_id = $1::uuid AND m.deleted_at IS NULL
		WHERE u.public_id = ANY($2) AND u.deleted_at IS NULL AND u.account_status = 'active'
	`, teamID, roster)
	if err != nil {
		return fmt.Errorf("resolve roster: %w", err)
	}
	userIDs, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return fmt.Errorf("scan roster: %w", err)
	}
	if len(userIDs) != len(roster) {
		return ErrRosterInvalid
	}
	if entered, err := personEntered(ctx, tx, tournament.ID, userIDs, entryID); err != nil {
		return err
	} else if entered {
		return ErrPlayerEntered
	}
	if _, err := tx.Exec(ctx, `DELETE FROM tournament_entry_players WHERE entry_id = $1::uuid`, entryID); err != nil {
		return fmt.Errorf("clear roster: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO tournament_entry_players (entry_id, tournament_id, user_id)
		SELECT $1::uuid, $2::uuid, id::uuid FROM unnest($3::text[]) AS id
	`, entryID, tournament.ID, userIDs); err != nil {
		return fmt.Errorf("insert roster: %w", err)
	}
	return nil
}

func countEntries(ctx context.Context, tx pgx.Tx, eventID string) (entryCounts, error) {
	var counts entryCounts
	if err := tx.QueryRow(ctx, `
		SELECT COUNT(*) FILTER (WHERE te.status = 'registered')::int,
		       COUNT(*) FILTER (WHERE te.status = 'pending')::int
		FROM tournament_entries te
		JOIN tournaments t ON t.id = te.tournament_id
		WHERE t.event_id = $1::uuid
	`, eventID).Scan(&counts.Registered, &counts.Pending); err != nil {
		return entryCounts{}, fmt.Errorf("count tournament entries: %w", err)
	}
	return counts, nil
}
