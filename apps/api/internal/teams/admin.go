package teams

import (
	"context"
	"fmt"
	"slices"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminaudit"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/jackc/pgx/v5"
)

// AdminTeamSummary is a team in the Admin Console's list, hidden and deleted
// ones included.
type AdminTeamSummary struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Slug string `json:"slug"`
	// School is nil for a team without one.
	School      *SchoolSummary `json:"school"`
	Owner       AdminMember    `json:"owner"`
	MemberCount int            `json:"member_count"`
	// OpenReports counts reports about the team that still need a decision.
	OpenReports    int        `json:"open_reports"`
	HiddenAt       *time.Time `json:"hidden_at"`
	HiddenCategory *string    `json:"hidden_category"`
	// DeletedAt is when the team was deleted; a team that is only hidden has
	// none.
	DeletedAt *time.Time `json:"deleted_at"`
	CreatedAt time.Time  `json:"created_at"`
	UpdatedAt time.Time  `json:"updated_at"`
}

// AdminMember is one person on a team as the Admin Console shows them.
type AdminMember struct {
	UserID        string `json:"user_id"`
	Name          string `json:"name"`
	AccountStatus string `json:"account_status"`
	Role          string `json:"role"`
}

// AdminTeam is one team with everything its page shows. It never carries the
// join password.
type AdminTeam struct {
	AdminTeamSummary
	Content Team `json:"content"`
	// Members holds at most 500 people, the owner first.
	Members []AdminMember `json:"members"`
	// PeopleTold counts who hiding the team would send a message to.
	PeopleTold int `json:"people_told"`
}

const adminTeamColumns = `t.id::text, t.name, t.slug,
	s.id::text, COALESCE(s.name, ''), COALESCE(s.slug, ''), COALESCE(s.city, ''), COALESCE(s.state, ''),
	u.id::text, u.name, u.account_status,
	(SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id AND m.deleted_at IS NULL)::int,
	(SELECT COUNT(*) FROM reports r
	 WHERE r.target_type = 'team' AND r.target_id = t.id AND r.deleted_at IS NULL
	   AND r.status IN ('open', 'in_review'))::int,
	t.hidden_at, t.hidden_category,
	CASE WHEN t.deleted_at IS DISTINCT FROM t.hidden_at THEN t.deleted_at END,
	t.created_at, t.updated_at`

const adminTeamTables = ` FROM teams t LEFT JOIN schools s ON s.id = t.school_id JOIN users u ON u.id = t.owner_user_id `

func scanAdminTeam(row pgx.Row) (AdminTeamSummary, error) {
	team := AdminTeamSummary{Owner: AdminMember{Role: RoleOwner}}
	var schoolID *string
	var school SchoolSummary
	err := row.Scan(&team.ID, &team.Name, &team.Slug,
		&schoolID, &school.Name, &school.Slug, &school.City, &school.State,
		&team.Owner.UserID, &team.Owner.Name, &team.Owner.AccountStatus, &team.MemberCount,
		&team.OpenReports, &team.HiddenAt, &team.HiddenCategory, &team.DeletedAt, &team.CreatedAt, &team.UpdatedAt)
	if schoolID != nil {
		school.ID = *schoolID
		team.School = &school
	}
	return team, adminmutation.Error(err)
}

// ListAdmin searches team names and slugs, newest first. The state filter
// reads "active" as shown and "inactive" as hidden.
func (r *PostgresRepository) ListAdmin(ctx context.Context, filter adminmutation.Filter) ([]AdminTeamSummary, error) {
	if err := filter.Validate(); err != nil {
		return nil, err
	}
	if !slices.Contains([]string{"", "active", "inactive", "deleted"}, filter.State) {
		return nil, apperror.Validation("invalid team state")
	}
	timestamp, id, before := filter.Cursor()
	order := "DESC"
	if before {
		order = "ASC"
	}
	rows, err := r.pool.Query(ctx, `SELECT `+adminTeamColumns+adminTeamTables+`
	 WHERE (lower(t.name) LIKE $1 OR t.slug LIKE $1)
	 AND ($2 = '' OR ($2 = 'active' AND t.deleted_at IS NULL) OR ($2 = 'inactive' AND t.hidden_at IS NOT NULL)
	      OR ($2 = 'deleted' AND t.deleted_at IS NOT NULL AND t.hidden_at IS NULL))
	 AND ($3::timestamptz IS NULL OR (NOT $5 AND (t.created_at, t.id) < ($3, $4::uuid)) OR ($5 AND (t.created_at, t.id) > ($3, $4::uuid)))
	 AND ($7 = '' OR t.owner_user_id = NULLIF($7, '')::uuid)
	 ORDER BY t.created_at `+order+`, t.id `+order+` LIMIT $6`,
		adminmutation.Contains(filter.Query), filter.State, timestamp, id, before, filter.Limit, filter.Owner)
	if err != nil {
		return nil, fmt.Errorf("list admin teams: %w", err)
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (AdminTeamSummary, error) { return scanAdminTeam(row) })
	if err != nil {
		return nil, fmt.Errorf("scan admin teams: %w", err)
	}
	if before {
		slices.Reverse(items)
	}
	return items, nil
}

// GetAdmin returns a team in any state, or adminmutation.ErrNotFound.
func (r *PostgresRepository) GetAdmin(ctx context.Context, id string) (AdminTeam, error) {
	if !adminmutation.UUID(id) {
		return AdminTeam{}, adminmutation.ErrNotFound
	}
	return loadAdminTeam(ctx, r.pool, id)
}

type adminTeamQueryer interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func loadAdminTeam(ctx context.Context, db adminTeamQueryer, id string) (AdminTeam, error) {
	summary, err := scanAdminTeam(db.QueryRow(ctx, `SELECT `+adminTeamColumns+adminTeamTables+`WHERE t.id = $1::uuid`, id))
	if err != nil {
		return AdminTeam{}, err
	}
	team := AdminTeam{AdminTeamSummary: summary}
	if team.Content, err = scanTeam(db.QueryRow(ctx, teamSelectSQL(`t.id = $1::uuid`, ``), id)); err != nil {
		return AdminTeam{}, fmt.Errorf("load admin team content: %w", err)
	}
	rows, err := db.Query(ctx, `
		SELECT u.id::text, u.name, u.account_status, m.role
		FROM team_members m JOIN users u ON u.id = m.user_id
		WHERE m.team_id = $1::uuid AND m.deleted_at IS NULL
		ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'captain' THEN 1 ELSE 2 END, LOWER(u.name), u.id
		LIMIT 500
	`, id)
	if err != nil {
		return AdminTeam{}, fmt.Errorf("list admin team members: %w", err)
	}
	if team.Members, err = pgx.CollectRows(rows, pgx.RowToStructByPos[AdminMember]); err != nil {
		return AdminTeam{}, fmt.Errorf("scan admin team members: %w", err)
	}
	if err := db.QueryRow(ctx, `SELECT COUNT(*)::int`+teamAudience+` AND u.account_status = 'active' WHERE t.id = $1::uuid`, id).Scan(&team.PeopleTold); err != nil {
		return AdminTeam{}, fmt.Errorf("count people told about admin team: %w", err)
	}
	return team, nil
}

// HideAdmin takes a team off the public site. Its members and tournament
// entries stay in place.
func (r *PostgresRepository) HideAdmin(ctx context.Context, id string, input adminmutation.HideCommand) (AdminTeam, error) {
	if err := input.Validate(); err != nil {
		return AdminTeam{}, err
	}
	return r.moderate(ctx, id, input.Command, adminaudit.ActionTeamHidden,
		`UPDATE teams SET hidden_at = NOW(), hidden_category = $2, deleted_at = NOW() WHERE id = $1::uuid`, input.Category)
}

// UnhideAdmin puts a hidden team back as it was.
func (r *PostgresRepository) UnhideAdmin(ctx context.Context, id string, command adminmutation.Command) (AdminTeam, error) {
	if err := command.Validate(true); err != nil {
		return AdminTeam{}, err
	}
	return r.moderate(ctx, id, command, adminaudit.ActionTeamUnhidden,
		`UPDATE teams SET hidden_at = NULL, hidden_category = NULL, deleted_at = NULL WHERE id = $1::uuid`)
}

func (r *PostgresRepository) moderate(ctx context.Context, id string, command adminmutation.Command, action adminaudit.Action, statement string, args ...any) (AdminTeam, error) {
	if !adminmutation.UUID(id) {
		return AdminTeam{}, adminmutation.ErrNotFound
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return AdminTeam{}, fmt.Errorf("begin team moderation: %w", err)
	}
	defer tx.Rollback(ctx)

	before, ownerID, err := lockModeratedTeam(ctx, tx, id)
	if err != nil {
		return AdminTeam{}, err
	}
	if !before.UpdatedAt.Equal(command.ExpectedUpdatedAt) {
		return AdminTeam{}, adminmutation.ErrConflict
	}
	if action == adminaudit.ActionTeamHidden && before.DeletedAt != nil ||
		action == adminaudit.ActionTeamUnhidden && before.HiddenAt == nil {
		return AdminTeam{}, adminmutation.ErrTransition
	}
	if action == adminaudit.ActionTeamUnhidden {
		if err := adminmutation.RequireOwner(ctx, tx, ownerID); err != nil {
			return AdminTeam{}, err
		}
	}
	if _, err := tx.Exec(ctx, statement, append([]any{id}, args...)...); err != nil {
		return AdminTeam{}, fmt.Errorf("moderate team: %w", err)
	}
	after, _, err := lockModeratedTeam(ctx, tx, id)
	if err != nil {
		return AdminTeam{}, err
	}
	if err := command.Audit(ctx, tx, action, adminaudit.EntityTeam, id, before, after); err != nil {
		return AdminTeam{}, err
	}
	category, hiddenAt := "", before.HiddenAt
	if after.HiddenAt != nil {
		category, hiddenAt = *after.HiddenCategory, after.HiddenAt
	}
	if err := notifyModeration(ctx, tx, id, category, *hiddenAt); err != nil {
		return AdminTeam{}, err
	}
	result, err := loadAdminTeam(ctx, tx, id)
	if err != nil {
		return AdminTeam{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AdminTeam{}, fmt.Errorf("commit team moderation: %w", err)
	}
	return result, nil
}

func lockModeratedTeam(ctx context.Context, tx pgx.Tx, id string) (adminaudit.ContentState, string, error) {
	var state adminaudit.ContentState
	var ownerID string
	err := tx.QueryRow(ctx, `
		SELECT slug, hidden_at, hidden_category, deleted_at, updated_at, owner_user_id::text
		FROM teams WHERE id = $1::uuid FOR UPDATE
	`, id).Scan(&state.Slug, &state.HiddenAt, &state.HiddenCategory, &state.DeletedAt, &state.UpdatedAt, &ownerID)
	return state, ownerID, adminmutation.Error(err)
}
