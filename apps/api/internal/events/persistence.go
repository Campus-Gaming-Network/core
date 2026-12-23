package events

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

func (r *PostgresRepository) createWithSlug(ctx context.Context, params CreateParams, slug string) (string, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return "", fmt.Errorf("begin event create: %w", err)
	}
	defer tx.Rollback(ctx)

	var eventID string
	err = tx.QueryRow(ctx, `
		INSERT INTO events (
			creator_user_id, host_school_id, title, slug, description, visibility,
			format, starts_at, ends_at, timezone, location_name, address, online_url,
			private_password_hash, capacity, cost, payment_note, payment_url,
			recurrence_rule, recurrence_until, idempotency_key, audience, event_type,
			host_team_id, host_club_id
		)
		SELECT $1::uuid, s.id, $3, $4, $5, $6, $7, $8, $9, $10,
		       NULLIF($11, ''), NULLIF($12, ''), NULLIF($13, ''),
		       NULLIF($14, ''), $15, $16, NULLIF($17, ''), NULLIF($18, ''),
		       NULLIF($19, ''), $20, NULLIF($21, '')::uuid, $22, $23,
		       NULLIF($24, '')::uuid, NULLIF($25, '')::uuid
		FROM schools s
		WHERE s.id = $2::uuid
		  AND s.deleted_at IS NULL
		  AND s.is_active = TRUE
		ON CONFLICT DO NOTHING
		RETURNING id::text
	`, params.CreatorUserID, params.HostSchoolID, params.Title, slug, params.Description,
		params.Visibility, params.Format, params.StartsAt, params.EndsAt, params.Timezone,
		params.LocationName, params.Address, params.OnlineURL, params.PrivatePasswordHash,
		nullableInt(params.Capacity), params.Cost, params.PaymentNote, params.PaymentURL,
		params.RecurrenceRule, nullableTime(params.RecurrenceUntil), params.IdempotencyKey,
		params.Audience, params.EventType, params.HostTeamID, params.HostClubID).Scan(&eventID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", r.createNoRowsError(ctx, tx, params.HostSchoolID, params.IdempotencyKey)
	}
	if err != nil {
		return "", fmt.Errorf("insert event: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO event_organizers (event_id, user_id, role)
		VALUES ($1::uuid, $2::uuid, 'creator')
	`, eventID, params.CreatorUserID); err != nil {
		return "", fmt.Errorf("insert event organizer: %w", err)
	}
	if err := writeActivity(ctx, tx, eventID, params.CreatorUserID, ActionCreated, nil, nil, nil); err != nil {
		return "", err
	}

	insertedGameCount, err := insertEventGames(ctx, tx, eventID, params.GameIDs)
	if err != nil {
		return "", err
	}
	if insertedGameCount != len(params.GameIDs) {
		return "", ErrGameNotFound
	}

	if err := tx.Commit(ctx); err != nil {
		return "", fmt.Errorf("commit event create: %w", err)
	}
	return slug, nil
}

func (r *PostgresRepository) createSeriesWithSlug(ctx context.Context, params CreateParams, slug string) (string, error) {
	schedule, err := newRecurrenceSchedule(
		params.RecurrenceRule,
		params.StartsAt,
		params.EndsAt,
		params.Timezone,
	)
	if err != nil {
		return "", err
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return "", fmt.Errorf("begin recurring event create: %w", err)
	}
	defer tx.Rollback(ctx)

	rootID, err := insertRecurringOccurrence(ctx, tx, params, slug, params.StartsAt, params.EndsAt, "")
	if errors.Is(err, pgx.ErrNoRows) {
		return "", r.createNoRowsError(ctx, tx, params.HostSchoolID, params.IdempotencyKey)
	}
	if err != nil {
		return "", err
	}
	if err := insertEventAssociations(ctx, tx, rootID, params); err != nil {
		return "", err
	}

	occurrence := 2
	for {
		start, end, err := schedule.occurrence(occurrence - 1)
		if err != nil {
			return "", fmt.Errorf("generate recurring event occurrence: %w", err)
		}
		if start.After(params.RecurrenceUntil) {
			break
		}
		childSlug := fmt.Sprintf("%s-%d", GenerateSlug(params.Title, params.CreatorUserID, start), occurrence)
		childID, err := insertRecurringOccurrence(ctx, tx, params, childSlug, start, end, rootID)
		if err != nil {
			return "", err
		}
		if err := insertEventAssociations(ctx, tx, childID, params); err != nil {
			return "", err
		}
		occurrence++
	}

	if err := tx.Commit(ctx); err != nil {
		return "", fmt.Errorf("commit recurring event create: %w", err)
	}
	return slug, nil
}

func insertRecurringOccurrence(ctx context.Context, tx pgx.Tx, params CreateParams, slug string, startsAt time.Time, endsAt time.Time, parentID string) (string, error) {
	// Only the series root carries the request's idempotency key.
	idempotencyKey := ""
	if parentID == "" {
		idempotencyKey = params.IdempotencyKey
	}
	var eventID string
	err := tx.QueryRow(ctx, `
		INSERT INTO events (
			creator_user_id, host_school_id, title, slug, description, visibility,
			format, starts_at, ends_at, timezone, location_name, address, online_url,
			private_password_hash, capacity, cost, payment_note, payment_url,
			recurrence_rule, recurrence_until, recurrence_parent_id, idempotency_key,
			audience, event_type, host_team_id, host_club_id
		)
		SELECT $1::uuid, s.id, $3, $4, $5, $6, $7, $8, $9, $10,
		       NULLIF($11, ''), NULLIF($12, ''), NULLIF($13, ''),
		       NULLIF($14, ''), $15, $16, NULLIF($17, ''), NULLIF($18, ''),
		       NULLIF($19, ''), $20, NULLIF($21, '')::uuid, NULLIF($22, '')::uuid, $23, $24,
		       NULLIF($25, '')::uuid, NULLIF($26, '')::uuid
		FROM schools s
		WHERE s.id = $2::uuid
		  AND s.deleted_at IS NULL
		  AND s.is_active = TRUE
		ON CONFLICT DO NOTHING
		RETURNING id::text
	`, params.CreatorUserID, params.HostSchoolID, params.Title, slug, params.Description,
		params.Visibility, params.Format, startsAt, endsAt, params.Timezone,
		params.LocationName, params.Address, params.OnlineURL, params.PrivatePasswordHash,
		nullableInt(params.Capacity), params.Cost, params.PaymentNote, params.PaymentURL,
		params.RecurrenceRule, nullableTime(params.RecurrenceUntil), parentID, idempotencyKey,
		params.Audience, params.EventType, params.HostTeamID, params.HostClubID).Scan(&eventID)
	if err != nil {
		return "", fmt.Errorf("insert recurring event occurrence: %w", err)
	}
	return eventID, nil
}

func insertEventAssociations(ctx context.Context, tx pgx.Tx, eventID string, params CreateParams) error {
	if _, err := tx.Exec(ctx, `
		INSERT INTO event_organizers (event_id, user_id, role)
		VALUES ($1::uuid, $2::uuid, 'creator')
	`, eventID, params.CreatorUserID); err != nil {
		return fmt.Errorf("insert event organizer: %w", err)
	}
	if err := writeActivity(ctx, tx, eventID, params.CreatorUserID, ActionCreated, nil, nil, nil); err != nil {
		return err
	}
	insertedGameCount, err := insertEventGames(ctx, tx, eventID, params.GameIDs)
	if err != nil {
		return err
	}
	if insertedGameCount != len(params.GameIDs) {
		return ErrGameNotFound
	}
	return nil
}

type hostTeamChecker interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// checkHostTeam returns ErrHostTeamNotAllowed unless userID is an active
// owner or captain of the live team teamID.
func checkHostTeam(ctx context.Context, checker hostTeamChecker, teamID string, userID string) error {
	var allowed bool
	if err := checker.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1
			FROM teams t
			JOIN team_members tm ON tm.team_id = t.id
			WHERE t.id::text = $1
			  AND t.deleted_at IS NULL
			  AND tm.user_id = $2::uuid
			  AND tm.deleted_at IS NULL
			  AND tm.role IN ('owner', 'captain')
		)
	`, teamID, userID).Scan(&allowed); err != nil {
		return fmt.Errorf("check event host team: %w", err)
	}
	if !allowed {
		return ErrHostTeamNotAllowed
	}
	return nil
}

// editableBy is a condition on event e that is true when the user whose ID is
// the SQL parameter userParam may edit it: an organizer, or an owner or
// editor of the published club that hosts it. Club access follows the club's
// roles, so someone removed from the club loses it unless they also organize
// the event.
func editableBy(userParam string) string {
	return `(EXISTS (
		    SELECT 1 FROM event_organizers editor_organizer
		    WHERE editor_organizer.event_id = e.id
		      AND editor_organizer.user_id = ` + userParam + `::uuid
		      AND editor_organizer.deleted_at IS NULL
		) OR ` + hostClubOfficer(userParam) + `)`
}

// hostClubOfficer is a condition on event e that is true when the user whose
// ID is the SQL parameter userParam owns or edits the published club that
// hosts it.
func hostClubOfficer(userParam string) string {
	return `EXISTS (
		    SELECT 1 FROM club_members editor_club_member
		    JOIN clubs editor_club ON editor_club.id = editor_club_member.club_id
		    WHERE editor_club.id = e.host_club_id
		      AND editor_club.deleted_at IS NULL
		      AND editor_club.status = 'published'
		      AND editor_club_member.user_id = ` + userParam + `::uuid
		      AND editor_club_member.role IN ('owner', 'editor')
		)`
}

// attendedByOthers is true for event e when someone other than its creator and
// userParam answered yes or maybe, or entered its tournament.
func attendedByOthers(userParam string) string {
	return `EXISTS (
		    SELECT 1 FROM (
		        SELECT r.user_id FROM event_rsvps r
		        WHERE r.event_id = e.id AND r.deleted_at IS NULL AND r.response IN ('yes', 'maybe')
		        UNION ALL
		        SELECT te.user_id FROM tournament_entries te
		        JOIN tournaments t ON t.id = te.tournament_id
		        WHERE t.event_id = e.id AND ` + activeEntry + ` AND te.user_id IS NOT NULL
		        UNION ALL
		        SELECT p.user_id FROM tournament_entry_players p
		        JOIN tournaments t ON t.id = p.tournament_id
		        WHERE t.event_id = e.id
		    ) attendee
		    WHERE attendee.user_id NOT IN (e.creator_user_id, ` + userParam + `::uuid)
		)`
}

// checkHostClub returns ErrHostClubNotAllowed unless clubID is a published
// club and, when requireOfficer is set, userID owns or edits it. It returns
// ErrHostClubSchool when the club is not at schoolID.
func checkHostClub(ctx context.Context, checker hostTeamChecker, clubID, userID, schoolID string, requireOfficer bool) error {
	var clubSchoolID string
	var officer bool
	err := checker.QueryRow(ctx, `
		SELECT c.school_id::text,
		       EXISTS (SELECT 1 FROM club_members m
		               WHERE m.club_id = c.id AND m.user_id = $2::uuid AND m.role IN ('owner', 'editor'))
		FROM clubs c
		WHERE c.id::text = $1 AND c.deleted_at IS NULL AND c.status = 'published'
	`, clubID, userID).Scan(&clubSchoolID, &officer)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrHostClubNotAllowed
	}
	if err != nil {
		return fmt.Errorf("check event host club: %w", err)
	}
	if requireOfficer && !officer {
		return ErrHostClubNotAllowed
	}
	if clubSchoolID != schoolID {
		return ErrHostClubSchool
	}
	return nil
}

type schoolExistenceChecker interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type editableEventLocker interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// lockEditableEvent locks the event with slug for an edit by userID, who must
// organize it or own or edit its host club. An event that ended before now
// cannot be edited.
func lockEditableEvent(ctx context.Context, locker editableEventLocker, slug string, userID string, now time.Time) (string, sql.NullString, time.Time, error) {
	var eventID string
	var currentPrivatePasswordHash sql.NullString
	var organizer bool
	var startsAt, endsAt time.Time
	err := locker.QueryRow(ctx, `
		SELECT e.id::text,
		       e.private_password_hash,
		       e.starts_at,
		       e.ends_at,
		       `+editableBy("$2")+` AS organizer
		FROM events e
		WHERE e.slug = $1
		  AND e.deleted_at IS NULL
		FOR UPDATE OF e
	`, strings.TrimSpace(slug), strings.TrimSpace(userID)).Scan(&eventID, &currentPrivatePasswordHash, &startsAt, &endsAt, &organizer)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", sql.NullString{}, time.Time{}, ErrEventNotFound
	}
	if err != nil {
		return "", sql.NullString{}, time.Time{}, fmt.Errorf("lock editable event: %w", err)
	}
	if !organizer {
		return "", sql.NullString{}, time.Time{}, ErrOrganizerRequired
	}
	if !now.Before(endsAt) {
		return "", sql.NullString{}, time.Time{}, ErrEventEnded
	}
	return eventID, currentPrivatePasswordHash, startsAt, nil
}

// errIdempotencyKeyTaken reports that an insert did nothing because an earlier
// request already created an event with the same idempotency key.
var errIdempotencyKeyTaken = errors.New("event idempotency key taken")

func (r *PostgresRepository) createNoRowsError(ctx context.Context, checker schoolExistenceChecker, hostSchoolID string, idempotencyKey string) error {
	if idempotencyKey != "" {
		var keyTaken bool
		if err := checker.QueryRow(ctx, `
			SELECT EXISTS (SELECT 1 FROM events WHERE idempotency_key = $1::uuid)
		`, idempotencyKey).Scan(&keyTaken); err != nil {
			return fmt.Errorf("check event idempotency key: %w", err)
		}
		if keyTaken {
			return errIdempotencyKeyTaken
		}
	}
	var schoolExists bool
	if err := checker.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1
			FROM schools
			WHERE id = $1::uuid
			  AND deleted_at IS NULL
			  AND is_active = TRUE
		)
	`, hostSchoolID).Scan(&schoolExists); err != nil {
		return fmt.Errorf("check host school: %w", err)
	}
	if !schoolExists {
		return ErrHostSchoolNotFound
	}
	return ErrSlugUnavailable
}

// eventForIdempotencyKey returns the event an earlier request created with
// key. The key must belong to the same creator and the event must still exist.
func (r *PostgresRepository) eventForIdempotencyKey(ctx context.Context, key string, creatorUserID string) (Event, error) {
	var slug string
	var replayable bool
	err := r.pool.QueryRow(ctx, `
		SELECT slug, COALESCE(creator_user_id = $2::uuid AND deleted_at IS NULL, FALSE)
		FROM events
		WHERE idempotency_key = $1::uuid
	`, key, creatorUserID).Scan(&slug, &replayable)
	if errors.Is(err, pgx.ErrNoRows) {
		return Event{}, ErrIdempotencyKeyReused
	}
	if err != nil {
		return Event{}, fmt.Errorf("load event by idempotency key: %w", err)
	}
	if !replayable {
		return Event{}, ErrIdempotencyKeyReused
	}
	return r.GetBySlug(ctx, slug)
}

func (r *PostgresRepository) eventIDBySlug(ctx context.Context, slug string) (string, error) {
	var eventID string
	err := r.pool.QueryRow(ctx, `
		SELECT id::text
		FROM events
		WHERE slug = $1
		  AND deleted_at IS NULL
	`, strings.TrimSpace(slug)).Scan(&eventID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrEventNotFound
	}
	if err != nil {
		return "", fmt.Errorf("get event id by slug: %w", err)
	}
	return eventID, nil
}

func insertEventGames(ctx context.Context, tx eventGameInserter, eventID string, gameIDs []string) (int, error) {
	rows, err := tx.Query(ctx, `
		INSERT INTO event_games (event_id, game_id)
		SELECT $1::uuid, g.id
		FROM games g
		WHERE g.id::text = ANY($2)
		  AND g.deleted_at IS NULL AND (g.is_active = TRUE OR g.user_submitted)
		ON CONFLICT (event_id, game_id) DO NOTHING
		RETURNING game_id::text
	`, eventID, gameIDs)
	if err != nil {
		return 0, fmt.Errorf("insert event games: %w", err)
	}
	defer rows.Close()

	count := 0
	for rows.Next() {
		var gameID string
		if err := rows.Scan(&gameID); err != nil {
			return 0, fmt.Errorf("scan inserted event game: %w", err)
		}
		count++
	}
	if err := rows.Err(); err != nil {
		return 0, fmt.Errorf("iterate inserted event games: %w", err)
	}
	return count, nil
}

func nullableInt(value *int) any {
	if value == nil {
		return nil
	}
	return *value
}

func nullableTime(value time.Time) any {
	if value.IsZero() {
		return nil
	}
	return value
}
