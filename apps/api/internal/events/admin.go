package events

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminaudit"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/jackc/pgx/v5"
)

// AdminEventSummary is an event in the Admin Console's list, private, hidden,
// and cancelled ones included.
type AdminEventSummary struct {
	ID         string        `json:"id"`
	Title      string        `json:"title"`
	Slug       string        `json:"slug"`
	Visibility string        `json:"visibility"`
	School     SchoolSummary `json:"school"`
	Creator    AdminPerson   `json:"creator"`
	StartsAt   time.Time     `json:"starts_at"`
	EndsAt     time.Time     `json:"ends_at"`
	// OpenReports counts reports about the event that still need a decision.
	OpenReports    int        `json:"open_reports"`
	HiddenAt       *time.Time `json:"hidden_at"`
	HiddenCategory *string    `json:"hidden_category"`
	// CancelledAt is when the event was cancelled, whether or not it is
	// hidden too.
	CancelledAt *time.Time `json:"cancelled_at"`
	CreatedAt   time.Time  `json:"created_at"`
	UpdatedAt   time.Time  `json:"updated_at"`
}

// AdminPerson names an account in an admin event record.
type AdminPerson struct {
	UserID        string `json:"user_id"`
	Name          string `json:"name"`
	AccountStatus string `json:"account_status"`
}

// AdminOrganizer is a person who runs an event, or did when it was cancelled.
type AdminOrganizer struct {
	AdminPerson
	Role string `json:"role"`
}

// AdminEvent is one event with everything its page shows. It never carries a
// private event's password.
type AdminEvent struct {
	AdminEventSummary
	Content    Event            `json:"content"`
	Organizers []AdminOrganizer `json:"organizers"`
	MaybeCount int              `json:"maybe_count"`
	// LaterDates counts the later dates of the event's series that hiding or
	// restoring "this and later dates" would also change.
	LaterDates int `json:"later_dates"`
	// PeopleTold counts who hiding this date would send a message to, and
	// PeopleToldWithLaterDates who hiding the later dates with it would.
	PeopleTold               int `json:"people_told"`
	PeopleToldWithLaterDates int `json:"people_told_with_later_dates"`
}

// AdminHide hides an event and, with LaterDates, every later date of its
// series.
type AdminHide struct {
	adminmutation.HideCommand
	LaterDates bool `json:"later_dates"`
}

// AdminUnhide restores a hidden event and, with LaterDates, the later dates
// of its series that were hidden with it.
type AdminUnhide struct {
	adminmutation.Command
	LaterDates bool `json:"later_dates"`
}

const adminEventColumns = `e.id::text, e.title, e.slug, e.visibility,
	s.id::text, s.name, s.slug, COALESCE(s.city, ''), COALESCE(s.state, ''),
	u.id::text, u.name, u.account_status, e.starts_at, e.ends_at,
	(SELECT COUNT(*) FROM reports r
	 WHERE r.target_type = 'event' AND r.target_id = e.id AND r.deleted_at IS NULL
	   AND r.status IN ('open', 'in_review'))::int,
	e.hidden_at, e.hidden_category,
	CASE WHEN e.deleted_at IS DISTINCT FROM e.hidden_at THEN e.deleted_at END,
	e.created_at, e.updated_at`

const adminEventTables = ` FROM events e JOIN schools s ON s.id = e.host_school_id JOIN users u ON u.id = e.creator_user_id `

func scanAdminEvent(row pgx.Row) (AdminEventSummary, error) {
	var event AdminEventSummary
	err := row.Scan(&event.ID, &event.Title, &event.Slug, &event.Visibility,
		&event.School.ID, &event.School.Name, &event.School.Slug, &event.School.City, &event.School.State,
		&event.Creator.UserID, &event.Creator.Name, &event.Creator.AccountStatus, &event.StartsAt, &event.EndsAt,
		&event.OpenReports, &event.HiddenAt, &event.HiddenCategory, &event.CancelledAt, &event.CreatedAt, &event.UpdatedAt)
	return event, adminmutation.Error(err)
}

// ListAdmin searches event titles and slugs, newest first. The state filter
// reads "active" as shown, "inactive" as hidden, and "deleted" as cancelled.
func (r *PostgresRepository) ListAdmin(ctx context.Context, filter adminmutation.Filter) ([]AdminEventSummary, error) {
	if err := filter.Validate(); err != nil {
		return nil, err
	}
	if !slices.Contains([]string{"", "active", "inactive", "deleted"}, filter.State) {
		return nil, apperror.Validation("invalid event state")
	}
	timestamp, id, before := filter.Cursor()
	order := "DESC"
	if before {
		order = "ASC"
	}
	rows, err := r.pool.Query(ctx, `SELECT `+adminEventColumns+adminEventTables+`
	 WHERE (lower(e.title) LIKE $1 OR e.slug LIKE $1)
	 AND ($2 = '' OR ($2 = 'active' AND e.deleted_at IS NULL) OR ($2 = 'inactive' AND e.hidden_at IS NOT NULL)
	      OR ($2 = 'deleted' AND e.deleted_at IS NOT NULL AND e.hidden_at IS NULL))
	 AND ($3 = '' OR ($3 = 'upcoming') = (e.ends_at > $4))
	 AND ($5::timestamptz IS NULL OR (NOT $7 AND (e.created_at, e.id) < ($5, $6::uuid)) OR ($7 AND (e.created_at, e.id) > ($5, $6::uuid)))
	 AND ($9 = '' OR e.creator_user_id = NULLIF($9, '')::uuid)
	 ORDER BY e.created_at `+order+`, e.id `+order+` LIMIT $8`,
		adminmutation.Contains(filter.Query), filter.State, filter.When, r.now(), timestamp, id, before, filter.Limit, filter.Owner)
	if err != nil {
		return nil, fmt.Errorf("list admin events: %w", err)
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (AdminEventSummary, error) { return scanAdminEvent(row) })
	if err != nil {
		return nil, fmt.Errorf("scan admin events: %w", err)
	}
	if before {
		slices.Reverse(items)
	}
	return items, nil
}

// GetAdmin returns an event in any state, or adminmutation.ErrNotFound.
func (r *PostgresRepository) GetAdmin(ctx context.Context, id string) (AdminEvent, error) {
	if !adminmutation.UUID(id) {
		return AdminEvent{}, adminmutation.ErrNotFound
	}
	return r.loadAdmin(ctx, r.pool, id)
}

type adminEventQueryer interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func (r *PostgresRepository) loadAdmin(ctx context.Context, db adminEventQueryer, id string) (AdminEvent, error) {
	summary, err := scanAdminEvent(db.QueryRow(ctx, `SELECT `+adminEventColumns+adminEventTables+`WHERE e.id = $1::uuid`, id))
	if err != nil {
		return AdminEvent{}, err
	}
	event := AdminEvent{AdminEventSummary: summary}
	if event.Content, err = scanEvent(db.QueryRow(ctx, eventSelectSQL(`e.id = $1::uuid`, ``), id), r.now()); err != nil {
		return AdminEvent{}, fmt.Errorf("load admin event content: %w", err)
	}
	if event.Content.Tournament, err = loadTournament(ctx, db, id); err != nil {
		return AdminEvent{}, err
	}
	rows, err := db.Query(ctx, `
		SELECT u.id::text, u.name, u.account_status, eo.role
		FROM event_organizers eo
		JOIN events e ON e.id = eo.event_id
		JOIN users u ON u.id = eo.user_id
		WHERE eo.event_id = $1::uuid AND (eo.deleted_at IS NULL OR eo.deleted_at = e.deleted_at)
		ORDER BY CASE eo.role WHEN 'creator' THEN 0 ELSE 1 END, eo.created_at, u.id
	`, id)
	if err != nil {
		return AdminEvent{}, fmt.Errorf("list admin event organizers: %w", err)
	}
	if event.Organizers, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (AdminOrganizer, error) {
		var organizer AdminOrganizer
		err := row.Scan(&organizer.UserID, &organizer.Name, &organizer.AccountStatus, &organizer.Role)
		return organizer, err
	}); err != nil {
		return AdminEvent{}, fmt.Errorf("scan admin event organizers: %w", err)
	}
	if err := db.QueryRow(ctx, `
		SELECT (SELECT COUNT(*) FROM event_rsvps r
		        WHERE r.event_id = e.id AND r.response = 'maybe' AND r.deleted_at IS NULL)::int,
		       (SELECT COUNT(*) FROM events later
		        WHERE COALESCE(e.recurrence_parent_id, e.id) IN (later.id, later.recurrence_parent_id)
		          AND later.id <> e.id AND later.starts_at >= e.starts_at
		          AND later.hidden_at IS NOT DISTINCT FROM e.hidden_at)::int
		FROM events e WHERE e.id = $1::uuid
	`, id).Scan(&event.MaybeCount, &event.LaterDates); err != nil {
		return AdminEvent{}, fmt.Errorf("count admin event: %w", err)
	}
	if err := db.QueryRow(ctx, `
		SELECT COUNT(DISTINCT u.id) FILTER (WHERE e.id = $1::uuid)::int, COUNT(DISTINCT u.id)::int
		`+moderationAudience+` AND u.account_status = 'active'
		WHERE e.id = $1::uuid OR EXISTS (
		    SELECT 1 FROM events target
		    WHERE target.id = $1::uuid
		      AND COALESCE(target.recurrence_parent_id, target.id) IN (e.id, e.recurrence_parent_id)
		      AND e.starts_at >= target.starts_at AND e.hidden_at IS NOT DISTINCT FROM target.hidden_at)
	`, id, r.now()).Scan(&event.PeopleTold, &event.PeopleToldWithLaterDates); err != nil {
		return AdminEvent{}, fmt.Errorf("count people told about admin event: %w", err)
	}
	return event, nil
}

// HideAdmin takes an event off the public site. A cancelled event can be
// hidden too, since its page stays up for CancelledEventVisibility.
func (r *PostgresRepository) HideAdmin(ctx context.Context, id string, input AdminHide) (AdminEvent, error) {
	if err := input.Validate(); err != nil {
		return AdminEvent{}, err
	}
	return r.moderate(ctx, id, input.Command, input.LaterDates, adminaudit.ActionEventHidden,
		func(event, target moderatedEvent) bool { return event.HiddenAt == nil },
		`UPDATE events SET hidden_at = NOW(), hidden_category = $2, deleted_at = COALESCE(deleted_at, NOW())
		 WHERE id = $1::uuid RETURNING `+moderatedEventColumns, input.Category)
}

// UnhideAdmin puts a hidden event back as it was: live, or still cancelled if
// it was cancelled before it was hidden.
func (r *PostgresRepository) UnhideAdmin(ctx context.Context, id string, input AdminUnhide) (AdminEvent, error) {
	if err := input.Validate(true); err != nil {
		return AdminEvent{}, err
	}
	return r.moderate(ctx, id, input.Command, input.LaterDates, adminaudit.ActionEventUnhidden,
		// One hide gives every date it covers the same hidden_at, so a date
		// hidden on its own stays hidden.
		func(event, target moderatedEvent) bool {
			return event.HiddenAt != nil && target.HiddenAt != nil && event.HiddenAt.Equal(*target.HiddenAt)
		},
		`UPDATE events SET hidden_at = NULL, hidden_category = NULL, deleted_at = NULLIF(deleted_at, hidden_at)
		 WHERE id = $1::uuid RETURNING `+moderatedEventColumns)
}

type moderatedEvent struct {
	ID        string
	CreatorID string
	adminaudit.ContentState
}

const moderatedEventColumns = `id::text, creator_user_id::text, slug, hidden_at, hidden_category, deleted_at, updated_at`

func scanModeratedEvent(row pgx.CollectableRow) (moderatedEvent, error) {
	var event moderatedEvent
	err := row.Scan(&event.ID, &event.CreatorID, &event.Slug, &event.HiddenAt, &event.HiddenCategory, &event.DeletedAt, &event.UpdatedAt)
	return event, err
}

// moderate runs statement on the event and, with laterDates, on the later
// dates of its series, for each one that applies, and audits every change in
// the same transaction. Only the event itself is checked against the version
// the admin saw.
func (r *PostgresRepository) moderate(
	ctx context.Context, id string, command adminmutation.Command, laterDates bool, action adminaudit.Action,
	applies func(event, target moderatedEvent) bool, statement string, args ...any,
) (AdminEvent, error) {
	if !adminmutation.UUID(id) {
		return AdminEvent{}, adminmutation.ErrNotFound
	}
	id = strings.ToLower(id)
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return AdminEvent{}, fmt.Errorf("begin event moderation: %w", err)
	}
	defer tx.Rollback(ctx)

	// Locked in ID order, so two admins acting on one series cannot deadlock.
	rows, err := tx.Query(ctx, `
		SELECT `+moderatedEventColumns+` FROM events
		WHERE id = $1::uuid OR ($2 AND EXISTS (
		    SELECT 1 FROM events target
		    WHERE target.id = $1::uuid
		      AND COALESCE(target.recurrence_parent_id, target.id) IN (events.id, events.recurrence_parent_id)
		      AND events.starts_at >= target.starts_at))
		ORDER BY id
		FOR UPDATE
	`, id, laterDates)
	if err != nil {
		return AdminEvent{}, fmt.Errorf("lock moderated events: %w", err)
	}
	locked, err := pgx.CollectRows(rows, scanModeratedEvent)
	if err != nil {
		return AdminEvent{}, fmt.Errorf("scan moderated events: %w", err)
	}
	index := slices.IndexFunc(locked, func(event moderatedEvent) bool { return event.ID == id })
	if index < 0 {
		return AdminEvent{}, adminmutation.ErrNotFound
	}
	target := locked[index]
	if !target.UpdatedAt.Equal(command.ExpectedUpdatedAt) {
		return AdminEvent{}, adminmutation.ErrConflict
	}
	if !applies(target, target) {
		return AdminEvent{}, adminmutation.ErrTransition
	}
	told := moderation{TargetID: id}
	for _, event := range locked {
		if !applies(event, target) {
			continue
		}
		if action == adminaudit.ActionEventUnhidden {
			if err := adminmutation.RequireOwner(ctx, tx, event.CreatorID); err != nil {
				return AdminEvent{}, err
			}
		}
		changedRows, err := tx.Query(ctx, statement, append([]any{event.ID}, args...)...)
		if err != nil {
			return AdminEvent{}, fmt.Errorf("moderate event: %w", err)
		}
		changed, err := pgx.CollectExactlyOneRow(changedRows, scanModeratedEvent)
		if err != nil {
			return AdminEvent{}, fmt.Errorf("moderate event: %w", err)
		}
		if err := command.Audit(ctx, tx, action, adminaudit.EntityEvent, event.ID, event.ContentState, changed.ContentState); err != nil {
			return AdminEvent{}, err
		}
		told.EventIDs = append(told.EventIDs, event.ID)
		// Every date covered shares one hidden_at and category.
		if changed.HiddenAt != nil {
			told.HiddenAt, told.Category = *changed.HiddenAt, *changed.HiddenCategory
		} else {
			told.HiddenAt = *event.HiddenAt
		}
	}
	if err := r.notifyModeration(ctx, tx, told); err != nil {
		return AdminEvent{}, err
	}
	result, err := r.loadAdmin(ctx, tx, id)
	if err != nil {
		return AdminEvent{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AdminEvent{}, fmt.Errorf("commit event moderation: %w", err)
	}
	return result, nil
}
