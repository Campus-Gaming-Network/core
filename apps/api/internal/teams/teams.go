// Package teams provides team management and membership operations.
package teams

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/emailoutbox"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/notifications"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/pagecursor"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/safety"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrTeamNotFound       = apperror.New(apperror.KindNotFound, "team_not_found", "team not found")
	ErrSchoolNotFound     = apperror.New(apperror.KindUnprocessable, "team_school_not_found", "school not found")
	ErrGameNotFound       = apperror.New(apperror.KindUnprocessable, "team_game_not_found", "game not found")
	ErrSlugUnavailable    = apperror.New(apperror.KindConflict, "team_slug_unavailable", "team slug unavailable")
	ErrNotTeamOwner       = apperror.New(apperror.KindAuthorization, "not_team_owner", "not team owner")
	ErrTeamMemberNotFound = apperror.New(apperror.KindUnprocessable, "team_member_not_found", "team member not found")
	ErrInvalidTeamRole    = apperror.New(apperror.KindValidation, "invalid_team_role", "invalid team role")
	// ErrOwnerCannotLeave reports an owner trying to leave; a team always has
	// an owner, so the owner transfers ownership first.
	ErrOwnerCannotLeave = apperror.New(apperror.KindConflict, "team_owner_cannot_leave", "transfer ownership before leaving the team")
	// ErrIdempotencyKeyReused reports a key whose original team belongs to
	// another owner or has since been deleted.
	ErrIdempotencyKeyReused = apperror.New(apperror.KindConflict, "idempotency_key_reused", "idempotency key was used by another request")
)

// errIdempotencyKeyTaken reports that an insert did nothing because an earlier
// request already created a team with the same idempotency key.
var errIdempotencyKeyTaken = errors.New("team idempotency key taken")

// Team member roles.
const (
	RoleOwner   = "owner"
	RoleCaptain = "captain"
	RoleMember  = "member"
)

// Team is a team as the public API reports it. ViewerRole and Members are set
// only for a signed-in viewer who belongs to the team.
type Team struct {
	ID          string          `json:"id"`
	CreatedAt   time.Time       `json:"-"`
	Name        string          `json:"name"`
	Slug        string          `json:"slug"`
	Description string          `json:"description"`
	OwnerUserID string          `json:"owner_user_id"`
	MemberCount int             `json:"member_count"`
	School      *SchoolSummary  `json:"school,omitempty"`
	Games       []GameSummary   `json:"games"`
	ViewerRole  *string         `json:"viewer_role,omitempty"`
	Members     []MemberSummary `json:"members,omitempty"`
}

// MemberSummary is one active member of a team.
type MemberSummary struct {
	UserID string `json:"user_id"`
	Name   string `json:"name"`
	Role   string `json:"role"`
}

// SchoolSummary identifies the school a team belongs to.
type SchoolSummary struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Slug  string `json:"slug"`
	City  string `json:"city,omitempty"`
	State string `json:"state,omitempty"`
}

// GameSummary identifies a game a team plays.
type GameSummary struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Slug string `json:"slug"`
	// HasCover reports a cover the site serves at /api/games/{slug}/cover.
	// It is false for a game hidden since the team chose it, whose cover the
	// site no longer serves.
	HasCover bool `json:"has_cover"`
}

// ListParams filters and pages the public team list. After and Before are
// mutually exclusive keyset cursors.
type ListParams struct {
	GameSlug   string
	SchoolSlug string
	Limit      int
	After      *pagecursor.Cursor
	Before     *pagecursor.Cursor
}

// CreateInput is the validated request to create a team.
type CreateInput struct {
	Name        string
	Description string
	OwnerUserID string
	SchoolID    string
	GameIDs     []string
	Password    string
	// IdempotencyKey is required by the HTTP API. A repeated key returns the
	// team the first request created instead of inserting another.
	IdempotencyKey string
}

// CreateParams is CreateInput plus the hash of the join password.
type CreateParams struct {
	CreateInput
	PasswordHash string
}

// Repository is the team store the HTTP layer depends on.
type Repository interface {
	Create(ctx context.Context, params CreateParams) (Team, error)
	PasswordHash(ctx context.Context, slug string) (string, error)
	Join(ctx context.Context, slug string, userID string) (Team, error)
	MembershipRole(ctx context.Context, slug string, userID string) (string, error)
	ListMembers(ctx context.Context, slug string) ([]MemberSummary, error)
	ListForUser(ctx context.Context, userID string, limit int) ([]Team, error)
	SetCaptain(ctx context.Context, slug string, ownerUserID string, memberUserID string, captain bool) (Team, error)
	TransferOwnership(ctx context.Context, slug string, ownerUserID string, newOwnerUserID string) (Team, error)
	Leave(ctx context.Context, slug string, userID string) (Team, error)
	RemoveMember(ctx context.Context, slug string, ownerUserID string, memberUserID string) (Team, error)
	ListPublic(ctx context.Context, params ListParams) ([]Team, error)
	GetBySlug(ctx context.Context, slug string) (Team, error)
}

// PostgresRepository is the PostgreSQL-backed team store.
type PostgresRepository struct {
	pool *pgxpool.Pool
	now  func() time.Time
}

// NewPostgresRepository returns a repository that reads and writes through pool.
func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{
		pool: pool,
		now:  time.Now,
	}
}

// NormalizeListParams applies the team's pagination and filter defaults.
func NormalizeListParams(params ListParams) ListParams {
	params.GameSlug = strings.TrimSpace(params.GameSlug)
	params.SchoolSlug = strings.TrimSpace(params.SchoolSlug)
	if params.Limit < 1 || params.Limit > 101 {
		params.Limit = 25
	}
	return params
}

// ValidateCreateInput checks a create request without touching the database.
func ValidateCreateInput(input CreateInput) error {
	if name := strings.TrimSpace(input.Name); name == "" || len(name) > 120 {
		return apperror.Validation("team name is required and must be 120 characters or fewer")
	}
	if err := safety.ValidateCleanText("team name", input.Name); err != nil {
		return err
	}
	if len(input.Description) > 5000 {
		return apperror.Validation("description must be 5,000 characters or fewer")
	}
	if err := safety.ValidateCleanText("description", input.Description); err != nil {
		return err
	}
	if strings.TrimSpace(input.OwnerUserID) == "" {
		return apperror.Validation("owner user is required")
	}
	if len(input.GameIDs) == 0 {
		return apperror.Validation("at least one game is required")
	}
	for _, gameID := range input.GameIDs {
		if strings.TrimSpace(gameID) == "" {
			return apperror.Validation("game IDs must be valid")
		}
	}
	if len(strings.TrimSpace(input.Password)) < 8 {
		return apperror.Validation("team join password must be at least 8 characters")
	}
	return nil
}

// GenerateSlug returns the slugified name plus a short hash of the owner, the
// creation time, and the name, so equal names get distinct slugs.
func GenerateSlug(name string, ownerUserID string, createdAt time.Time) string {
	base := Slugify(name)
	hash := sha256.Sum256([]byte(strings.Join([]string{
		strings.TrimSpace(ownerUserID),
		createdAt.UTC().Format(time.RFC3339Nano),
		strings.TrimSpace(name),
	}, "|")))
	suffix := base64.RawURLEncoding.EncodeToString(hash[:])[:8]

	return base + "-" + suffix
}

// Slugify lowercases value, keeps letters and digits, and joins words with
// single hyphens. It returns "team" when nothing remains.
func Slugify(value string) string {
	var builder strings.Builder
	previousHyphen := false

	for _, character := range strings.ToLower(strings.TrimSpace(value)) {
		isAlphaNumeric := (character >= 'a' && character <= 'z') || (character >= '0' && character <= '9')
		isSeparator := character == ' ' || character == '-' || character == '_'

		switch {
		case isAlphaNumeric:
			builder.WriteRune(character)
			previousHyphen = false
		case isSeparator && !previousHyphen && builder.Len() > 0:
			builder.WriteRune('-')
			previousHyphen = true
		}
	}

	result := strings.Trim(builder.String(), "-")
	if result == "" {
		return "team"
	}
	return result
}

// Create inserts a team, its owner membership, and its games in one
// transaction. A repeated idempotency key returns the original team.
func (r *PostgresRepository) Create(ctx context.Context, params CreateParams) (Team, error) {
	if err := ValidateCreateInput(params.CreateInput); err != nil {
		return Team{}, err
	}
	if strings.TrimSpace(params.PasswordHash) == "" {
		return Team{}, apperror.Validation("team password hash is required")
	}

	params = normalizeCreateParams(params)
	if params.SchoolID != "" && !adminmutation.UUID(params.SchoolID) {
		return Team{}, ErrSchoolNotFound
	}
	baseSlug := GenerateSlug(params.Name, params.OwnerUserID, r.now())
	for attempt := 0; attempt < 5; attempt++ {
		slug := baseSlug
		if attempt > 0 {
			slug = fmt.Sprintf("%s-%d", baseSlug, attempt+1)
		}

		createdSlug, err := r.createWithSlug(ctx, params, slug)
		if errors.Is(err, ErrSlugUnavailable) {
			continue
		}
		if errors.Is(err, errIdempotencyKeyTaken) {
			return r.teamForIdempotencyKey(ctx, params.IdempotencyKey, params.OwnerUserID)
		}
		if err != nil {
			return Team{}, err
		}
		return r.GetBySlug(ctx, createdSlug)
	}

	return Team{}, ErrSlugUnavailable
}

// ListPublic returns teams newest first, filtered by game or school, using
// keyset pagination.
func (r *PostgresRepository) ListPublic(ctx context.Context, params ListParams) ([]Team, error) {
	params = NormalizeListParams(params)
	if params.After != nil && params.Before != nil {
		return nil, pagecursor.ErrInvalid
	}

	whereClause := `
		t.deleted_at IS NULL
		AND ($1 = '' OR EXISTS (
			SELECT 1
			FROM team_games filter_tg
			JOIN games filter_g ON filter_g.id = filter_tg.game_id
			WHERE filter_tg.team_id = t.id
			  AND filter_g.slug = $1
			  AND filter_g.deleted_at IS NULL
		))
		AND ($2 = '' OR s.slug = $2)
	`
	arguments := []any{params.GameSlug, params.SchoolSlug}
	order := "ORDER BY t.created_at DESC, t.id"
	if params.After != nil {
		whereClause += fmt.Sprintf(" AND (t.created_at < $%d OR (t.created_at = $%d AND t.id > $%d::uuid))", len(arguments)+1, len(arguments)+1, len(arguments)+2)
		arguments = append(arguments, params.After.Timestamp, params.After.ID)
	}
	if params.Before != nil {
		whereClause += fmt.Sprintf(" AND (t.created_at > $%d OR (t.created_at = $%d AND t.id < $%d::uuid))", len(arguments)+1, len(arguments)+1, len(arguments)+2)
		arguments = append(arguments, params.Before.Timestamp, params.Before.ID)
		order = "ORDER BY t.created_at, t.id DESC"
	}
	arguments = append(arguments, params.Limit)
	tailClause := fmt.Sprintf(" %s LIMIT $%d", order, len(arguments))

	rows, err := r.pool.Query(ctx, teamSelectSQL(whereClause, tailClause), arguments...)
	if err != nil {
		return nil, fmt.Errorf("list teams: %w", err)
	}
	defer rows.Close()

	result := make([]Team, 0, params.Limit)
	for rows.Next() {
		team, err := scanTeam(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, team)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate teams: %w", err)
	}
	if params.Before != nil {
		reverseTeams(result)
	}
	return result, nil
}

func reverseTeams(teams []Team) {
	for left, right := 0, len(teams)-1; left < right; left, right = left+1, right-1 {
		teams[left], teams[right] = teams[right], teams[left]
	}
}

// GetBySlug returns the team with the given slug, or ErrTeamNotFound.
func (r *PostgresRepository) GetBySlug(ctx context.Context, slug string) (Team, error) {
	row := r.pool.QueryRow(ctx, teamSelectSQL(`
		t.deleted_at IS NULL
		AND t.slug = $1
	`, ``), strings.TrimSpace(slug))
	return scanTeam(row)
}

// PasswordHash returns the team's join password hash, or ErrTeamNotFound.
func (r *PostgresRepository) PasswordHash(ctx context.Context, slug string) (string, error) {
	var hash string
	err := r.pool.QueryRow(ctx, `
		SELECT password_hash
		FROM teams
		WHERE slug = $1
		  AND deleted_at IS NULL
	`, strings.TrimSpace(slug)).Scan(&hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrTeamNotFound
	}
	if err != nil {
		return "", fmt.Errorf("get team password hash: %w", err)
	}
	return hash, nil
}

// Join adds the user to the team as a member and tells the owner. Joining a
// team the user already belongs to is not an error and tells no one.
func (r *PostgresRepository) Join(ctx context.Context, slug string, userID string) (Team, error) {
	slug = strings.TrimSpace(slug)
	userID = strings.TrimSpace(userID)
	if slug == "" || userID == "" {
		return Team{}, apperror.Validation("team slug and user are required")
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Team{}, fmt.Errorf("begin join team: %w", err)
	}
	defer tx.Rollback(ctx)

	// The share lock holds off a delete until the membership commits. A
	// delete that commits first makes the row stop matching, and the join
	// finds no team.
	var teamID string
	err = tx.QueryRow(ctx, `
		SELECT id::text
		FROM teams
		WHERE slug = $1
		  AND deleted_at IS NULL
		FOR SHARE
	`, slug).Scan(&teamID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Team{}, ErrTeamNotFound
	}
	if err != nil {
		return Team{}, fmt.Errorf("lock team for join: %w", err)
	}

	// An active member's row is left as it is and returns nothing, so only a
	// membership that starts here produces a notice. Its time keeps each
	// join's email apart from an earlier one's.
	var joinedAt time.Time
	err = tx.QueryRow(ctx, `
		INSERT INTO team_members (team_id, user_id, role)
		VALUES ($1::uuid, $2::uuid, 'member')
		ON CONFLICT (team_id, user_id)
		DO UPDATE SET role = 'member', deleted_at = NULL
		WHERE team_members.deleted_at IS NOT NULL
		RETURNING NOW()
	`, teamID, userID).Scan(&joinedAt)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return Team{}, fmt.Errorf("join team: %w", err)
	}
	if err == nil {
		owner, err := teamNoticeRecipient(ctx, tx, teamID, "", userID)
		if err != nil {
			return Team{}, err
		}
		if owner.UserID != userID {
			if err := notifications.Insert(ctx, tx, notifications.Input{
				UserID: owner.UserID,
				Type:   notifications.TypeTeamMemberJoined,
				Title:  "New team member",
				Body:   owner.Notice.PersonName + " joined " + owner.Notice.TeamName + ".",
				TeamID: teamID,
			}); err != nil {
				return Team{}, err
			}
			if err := owner.enqueue(ctx, tx, emailoutbox.KindTeamMemberJoined,
				fmt.Sprintf("team-member-joined:%s:%s:%d", teamID, userID, joinedAt.UnixNano())); err != nil {
				return Team{}, err
			}
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Team{}, fmt.Errorf("commit join team: %w", err)
	}

	return r.teamForViewer(ctx, slug, userID)
}

type noticeRecipient struct {
	UserID string
	// Email is empty when the recipient's account cannot receive email.
	Email  string
	Notice NoticePayload
}

// teamNoticeRecipient reads the recipient of a notice about teamID, which is
// recipientUserID or, when that is empty, the team's owner. personUserID is
// the person the notice is about.
func teamNoticeRecipient(ctx context.Context, tx pgx.Tx, teamID string, recipientUserID string, personUserID string) (noticeRecipient, error) {
	var recipient noticeRecipient
	err := tx.QueryRow(ctx, `
		SELECT recipient.id::text,
		       CASE WHEN recipient.deleted_at IS NULL AND recipient.account_status = 'active'
		            THEN recipient.email::text ELSE '' END,
		       t.name, t.slug, person.name
		FROM teams t
		JOIN users recipient ON recipient.id = COALESCE(NULLIF($2, '')::uuid, t.owner_user_id)
		JOIN users person ON person.id = $3::uuid
		WHERE t.id = $1::uuid
	`, teamID, recipientUserID, personUserID).Scan(
		&recipient.UserID, &recipient.Email,
		&recipient.Notice.TeamName, &recipient.Notice.TeamSlug, &recipient.Notice.PersonName,
	)
	if err != nil {
		return noticeRecipient{}, fmt.Errorf("load team notice: %w", err)
	}
	return recipient, nil
}

// enqueue queues the notice email of kind, unless the recipient cannot
// receive email.
func (r noticeRecipient) enqueue(ctx context.Context, tx pgx.Tx, kind string, idempotencyKey string) error {
	if r.Email == "" {
		return nil
	}
	if err := emailoutbox.Enqueue(ctx, tx, emailoutbox.Intent{
		Kind:           kind,
		Recipient:      r.Email,
		Payload:        r.Notice,
		IdempotencyKey: idempotencyKey,
	}); err != nil {
		return fmt.Errorf("enqueue %s email: %w", kind, err)
	}
	return nil
}

// MembershipRole returns the user's role on the team, or "" when the user is
// not a member or the team does not exist.
func (r *PostgresRepository) MembershipRole(ctx context.Context, slug string, userID string) (string, error) {
	var role string
	err := r.pool.QueryRow(ctx, `
		SELECT m.role
		FROM teams t
		JOIN team_members m ON m.team_id = t.id
		WHERE t.slug = $1
		  AND t.deleted_at IS NULL
		  AND m.user_id = $2::uuid
		  AND m.deleted_at IS NULL
	`, strings.TrimSpace(slug), strings.TrimSpace(userID)).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("get team membership role: %w", err)
	}
	return role, nil
}

// ListMembers returns the team's active members.
func (r *PostgresRepository) ListMembers(ctx context.Context, slug string) ([]MemberSummary, error) {
	teamID, err := r.teamIDBySlug(ctx, slug)
	if err != nil {
		return nil, err
	}
	rows, err := r.pool.Query(ctx, `
		SELECT m.user_id::text, u.name, m.role
		FROM team_members m
		JOIN users u ON u.id = m.user_id
		WHERE m.team_id = $1::uuid
		  AND m.deleted_at IS NULL
		  AND u.deleted_at IS NULL
		  AND u.account_status = 'active'
		ORDER BY CASE m.role
		           WHEN 'owner' THEN 0
		           WHEN 'captain' THEN 1
		           ELSE 2
		         END,
		         LOWER(u.name), u.id::text
	`, teamID)
	if err != nil {
		return nil, fmt.Errorf("list team members: %w", err)
	}
	defer rows.Close()

	members := []MemberSummary{}
	for rows.Next() {
		var member MemberSummary
		if err := rows.Scan(&member.UserID, &member.Name, &member.Role); err != nil {
			return nil, fmt.Errorf("scan team member: %w", err)
		}
		members = append(members, member)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate team members: %w", err)
	}
	return members, nil
}

// ListForUser returns up to limit teams the user belongs to, with the user's
// role on each.
func (r *PostgresRepository) ListForUser(ctx context.Context, userID string, limit int) ([]Team, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil, apperror.Validation("user is required")
	}
	if limit < 1 || limit > 25 {
		limit = 10
	}

	rows, err := r.pool.Query(ctx, teamSelectForUserSQL(`
		t.deleted_at IS NULL
		AND viewer_membership.user_id = $1::uuid
		AND viewer_membership.deleted_at IS NULL
	`, `
		ORDER BY CASE viewer_membership.role
		           WHEN 'owner' THEN 0
		           WHEN 'captain' THEN 1
		           ELSE 2
		         END,
		         viewer_membership.created_at DESC,
		         t.created_at DESC,
		         t.id
		LIMIT $2
	`), userID, limit)
	if err != nil {
		return nil, fmt.Errorf("list user teams: %w", err)
	}
	defer rows.Close()

	result := make([]Team, 0, limit)
	for rows.Next() {
		team, err := scanTeamWithRole(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, team)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate user teams: %w", err)
	}
	return result, nil
}

// SetCaptain promotes or demotes a non-owner member. Only the team's owner may
// call it.
func (r *PostgresRepository) SetCaptain(ctx context.Context, slug string, ownerUserID string, memberUserID string, captain bool) (Team, error) {
	slug = strings.TrimSpace(slug)
	ownerUserID = strings.TrimSpace(ownerUserID)
	memberUserID = strings.TrimSpace(memberUserID)
	if slug == "" || ownerUserID == "" || memberUserID == "" {
		return Team{}, apperror.Validation("team slug, owner, and member are required")
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Team{}, fmt.Errorf("begin set captain: %w", err)
	}
	defer tx.Rollback(ctx)

	teamID, err := r.teamIDForOwner(ctx, tx, slug, ownerUserID)
	if err != nil {
		return Team{}, err
	}
	role, err := activeMemberRole(ctx, tx, teamID, memberUserID)
	if err != nil {
		return Team{}, err
	}
	if role == RoleOwner {
		return Team{}, ErrInvalidTeamRole
	}

	nextRole := RoleMember
	if captain {
		nextRole = RoleCaptain
	}
	if _, err := tx.Exec(ctx, `
		UPDATE team_members
		SET role = $3
		WHERE team_id = $1::uuid
		  AND user_id = $2::uuid
		  AND deleted_at IS NULL
	`, teamID, memberUserID, nextRole); err != nil {
		return Team{}, fmt.Errorf("set team captain: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Team{}, fmt.Errorf("commit set captain: %w", err)
	}

	return r.teamForViewer(ctx, slug, ownerUserID)
}

// TransferOwnership makes an active member the owner and demotes the previous
// owner to member. Only the team's owner may call it.
func (r *PostgresRepository) TransferOwnership(ctx context.Context, slug string, ownerUserID string, newOwnerUserID string) (Team, error) {
	slug = strings.TrimSpace(slug)
	ownerUserID = strings.TrimSpace(ownerUserID)
	newOwnerUserID = strings.TrimSpace(newOwnerUserID)
	if slug == "" || ownerUserID == "" || newOwnerUserID == "" {
		return Team{}, apperror.Validation("team slug, owner, and new owner are required")
	}
	if ownerUserID == newOwnerUserID {
		return Team{}, ErrInvalidTeamRole
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Team{}, fmt.Errorf("begin transfer team ownership: %w", err)
	}
	defer tx.Rollback(ctx)

	teamID, err := r.teamIDForOwner(ctx, tx, slug, ownerUserID)
	if err != nil {
		return Team{}, err
	}
	if _, err := activeMemberRole(ctx, tx, teamID, newOwnerUserID); err != nil {
		return Team{}, err
	}
	if _, err := tx.Exec(ctx, `
		UPDATE teams
		SET owner_user_id = $2::uuid
		WHERE id = $1::uuid
		  AND deleted_at IS NULL
	`, teamID, newOwnerUserID); err != nil {
		return Team{}, fmt.Errorf("transfer team ownership: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		UPDATE team_members
		SET role = CASE
			WHEN user_id = $2::uuid THEN 'owner'
			WHEN user_id = $3::uuid THEN 'member'
			WHEN role = 'owner' THEN 'member'
			ELSE role
		END
		WHERE team_id = $1::uuid
		  AND deleted_at IS NULL
	`, teamID, newOwnerUserID, ownerUserID); err != nil {
		return Team{}, fmt.Errorf("update team ownership roles: %w", err)
	}
	newOwner, err := teamNoticeRecipient(ctx, tx, teamID, newOwnerUserID, ownerUserID)
	if err != nil {
		return Team{}, err
	}
	if err := notifications.Insert(ctx, tx, notifications.Input{
		UserID: newOwnerUserID,
		Type:   notifications.TypeTeamOwnershipTransferred,
		Title:  "You own a team",
		Body:   newOwner.Notice.PersonName + " made you the owner of " + newOwner.Notice.TeamName + ".",
		TeamID: teamID,
	}); err != nil {
		return Team{}, err
	}
	var transferredAt time.Time
	if err := tx.QueryRow(ctx, `SELECT NOW()`).Scan(&transferredAt); err != nil {
		return Team{}, fmt.Errorf("read transfer time: %w", err)
	}
	if err := newOwner.enqueue(ctx, tx, emailoutbox.KindTeamOwnershipTransferred,
		fmt.Sprintf("team-ownership-transferred:%s:%s:%d", teamID, newOwnerUserID, transferredAt.UnixNano())); err != nil {
		return Team{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Team{}, fmt.Errorf("commit transfer team ownership: %w", err)
	}

	return r.teamForViewer(ctx, slug, ownerUserID)
}

// Leave ends the user's membership and returns the team as a non-member sees
// it. The owner cannot leave until they transfer ownership. A captain who
// leaves stops being one; rejoining with the password starts as a member.
func (r *PostgresRepository) Leave(ctx context.Context, slug string, userID string) (Team, error) {
	slug = strings.TrimSpace(slug)
	userID = strings.TrimSpace(userID)
	if slug == "" || userID == "" {
		return Team{}, apperror.Validation("team slug and user are required")
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Team{}, fmt.Errorf("begin leave team: %w", err)
	}
	defer tx.Rollback(ctx)

	// Lock the team so a concurrent ownership transfer cannot hand it to a
	// member who is leaving.
	var teamID string
	err = tx.QueryRow(ctx, `
		SELECT id::text
		FROM teams
		WHERE slug = $1
		  AND deleted_at IS NULL
		FOR UPDATE
	`, slug).Scan(&teamID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Team{}, ErrTeamNotFound
	}
	if err != nil {
		return Team{}, fmt.Errorf("lock team to leave: %w", err)
	}
	role, err := activeMemberRole(ctx, tx, teamID, userID)
	if err != nil {
		return Team{}, err
	}
	if role == RoleOwner {
		return Team{}, ErrOwnerCannotLeave
	}
	if err := endMembership(ctx, tx, teamID, userID); err != nil {
		return Team{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Team{}, fmt.Errorf("commit leave team: %w", err)
	}

	return r.GetBySlug(ctx, slug)
}

// RemoveMember ends another member's membership, captain or not. Only the
// team's owner may call it, and the owner cannot remove themselves. The
// removed person may rejoin with the team password.
func (r *PostgresRepository) RemoveMember(ctx context.Context, slug string, ownerUserID string, memberUserID string) (Team, error) {
	slug = strings.TrimSpace(slug)
	ownerUserID = strings.TrimSpace(ownerUserID)
	memberUserID = strings.TrimSpace(memberUserID)
	if slug == "" || ownerUserID == "" || memberUserID == "" {
		return Team{}, apperror.Validation("team slug, owner, and member are required")
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Team{}, fmt.Errorf("begin remove team member: %w", err)
	}
	defer tx.Rollback(ctx)

	teamID, err := r.teamIDForOwner(ctx, tx, slug, ownerUserID)
	if err != nil {
		return Team{}, err
	}
	role, err := activeMemberRole(ctx, tx, teamID, memberUserID)
	if err != nil {
		return Team{}, err
	}
	if role == RoleOwner {
		return Team{}, ErrInvalidTeamRole
	}
	if err := endMembership(ctx, tx, teamID, memberUserID); err != nil {
		return Team{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Team{}, fmt.Errorf("commit remove team member: %w", err)
	}

	return r.teamForViewer(ctx, slug, ownerUserID)
}

// endMembership soft-deletes an active membership and clears its captain
// role, so a later rejoin starts as a member.
func endMembership(ctx context.Context, tx pgx.Tx, teamID string, userID string) error {
	if _, err := tx.Exec(ctx, `
		UPDATE team_members
		SET deleted_at = NOW(),
		    role = 'member'
		WHERE team_id = $1::uuid
		  AND user_id = $2::uuid
		  AND deleted_at IS NULL
	`, teamID, userID); err != nil {
		return fmt.Errorf("end team membership: %w", err)
	}
	return nil
}

func (r *PostgresRepository) createWithSlug(ctx context.Context, params CreateParams, slug string) (string, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return "", fmt.Errorf("begin team create: %w", err)
	}
	defer tx.Rollback(ctx)

	var teamID string
	err = tx.QueryRow(ctx, `
		INSERT INTO teams (owner_user_id, school_id, name, slug, description, password_hash, idempotency_key)
		SELECT $1::uuid, s.id, $3, $4, $5, $6, NULLIF($7, '')::uuid
		FROM (SELECT NULLIF($2, '')::uuid AS school_id) input
		LEFT JOIN schools s ON s.id = input.school_id
		                   AND s.deleted_at IS NULL
		                   AND s.is_active = TRUE
		WHERE input.school_id IS NULL OR s.id IS NOT NULL
		ON CONFLICT DO NOTHING
		RETURNING id::text
	`, params.OwnerUserID, params.SchoolID, params.Name, slug, params.Description, params.PasswordHash, params.IdempotencyKey).Scan(&teamID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", r.createNoRowsError(ctx, tx, params.SchoolID, params.IdempotencyKey)
	}
	if err != nil {
		return "", fmt.Errorf("insert team: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO team_members (team_id, user_id, role)
		VALUES ($1::uuid, $2::uuid, 'owner')
	`, teamID, params.OwnerUserID); err != nil {
		return "", fmt.Errorf("insert team owner: %w", err)
	}

	insertedGameCount, err := insertTeamGames(ctx, tx, teamID, params.GameIDs)
	if err != nil {
		return "", err
	}
	if insertedGameCount != len(params.GameIDs) {
		return "", ErrGameNotFound
	}

	if err := tx.Commit(ctx); err != nil {
		return "", fmt.Errorf("commit team create: %w", err)
	}
	return slug, nil
}

type teamScanner interface {
	Scan(dest ...any) error
}

type teamGameInserter interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

func scanTeam(scanner teamScanner) (Team, error) {
	var team Team
	var schoolID sql.NullString
	var schoolName sql.NullString
	var schoolSlug sql.NullString
	var schoolCity sql.NullString
	var schoolState sql.NullString
	var gameIDs []string
	var gameNames []string
	var gameSlugs []string
	var gameCovers []bool

	err := scanner.Scan(
		&team.ID,
		&team.CreatedAt,
		&team.Name,
		&team.Slug,
		&team.Description,
		&team.OwnerUserID,
		&team.MemberCount,
		&schoolID,
		&schoolName,
		&schoolSlug,
		&schoolCity,
		&schoolState,
		&gameIDs,
		&gameNames,
		&gameSlugs,
		&gameCovers,
	)
	if err != nil {
		return Team{}, err
	}

	if schoolID.Valid {
		team.School = &SchoolSummary{
			ID:    schoolID.String,
			Name:  schoolName.String,
			Slug:  schoolSlug.String,
			City:  schoolCity.String,
			State: schoolState.String,
		}
	}

	team.Games = make([]GameSummary, 0, len(gameIDs))
	for index := range gameIDs {
		team.Games = append(team.Games, GameSummary{
			ID:       gameIDs[index],
			Name:     gameNames[index],
			Slug:     gameSlugs[index],
			HasCover: gameCovers[index],
		})
	}

	return team, nil
}

func scanTeamWithRole(scanner teamScanner) (Team, error) {
	var role string
	var team Team
	var schoolID sql.NullString
	var schoolName sql.NullString
	var schoolSlug sql.NullString
	var schoolCity sql.NullString
	var schoolState sql.NullString
	var gameIDs []string
	var gameNames []string
	var gameSlugs []string
	var gameCovers []bool

	err := scanner.Scan(
		&team.ID,
		&team.CreatedAt,
		&team.Name,
		&team.Slug,
		&team.Description,
		&team.OwnerUserID,
		&team.MemberCount,
		&schoolID,
		&schoolName,
		&schoolSlug,
		&schoolCity,
		&schoolState,
		&gameIDs,
		&gameNames,
		&gameSlugs,
		&gameCovers,
		&role,
	)
	if err != nil {
		return Team{}, err
	}

	if schoolID.Valid {
		team.School = &SchoolSummary{
			ID:    schoolID.String,
			Name:  schoolName.String,
			Slug:  schoolSlug.String,
			City:  schoolCity.String,
			State: schoolState.String,
		}
	}

	team.Games = make([]GameSummary, 0, len(gameIDs))
	for index := range gameIDs {
		team.Games = append(team.Games, GameSummary{
			ID:       gameIDs[index],
			Name:     gameNames[index],
			Slug:     gameSlugs[index],
			HasCover: gameCovers[index],
		})
	}
	if role != "" {
		team.ViewerRole = &role
	}

	return team, nil
}

func teamSelectSQL(whereClause string, tailClause string) string {
	return `
		SELECT t.id::text, t.created_at, t.name, t.slug, t.description, t.owner_user_id::text,
		       COALESCE(member_counts.member_count, 0)::int,
		       s.id::text, s.name, s.slug, COALESCE(s.city, ''), COALESCE(s.state, ''),
		       COALESCE(
		           array_agg(g.id::text ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::text[]
		       ),
		       COALESCE(
		           array_agg(g.name ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::text[]
		       ),
		       COALESCE(
		           array_agg(g.slug ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::text[]
		       ),
		       COALESCE(
		           array_agg(g.is_active AND EXISTS(SELECT 1 FROM game_covers gc WHERE gc.game_id = g.id)
		                     ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::boolean[]
		       )
		FROM teams t
		LEFT JOIN schools s ON s.id = t.school_id
		LEFT JOIN team_games tg ON tg.team_id = t.id
		LEFT JOIN games g ON g.id = tg.game_id AND g.deleted_at IS NULL
		LEFT JOIN LATERAL (
			SELECT COUNT(*) AS member_count
			FROM team_members m
			WHERE m.team_id = t.id
			  AND m.deleted_at IS NULL
		) member_counts ON TRUE
		WHERE ` + whereClause + `
		GROUP BY t.id, t.created_at, t.name, t.slug, t.description, t.owner_user_id,
		         s.id, s.name, s.slug, s.city, s.state, member_counts.member_count
	` + tailClause
}

func teamSelectForUserSQL(whereClause string, tailClause string) string {
	return `
		SELECT t.id::text, t.created_at, t.name, t.slug, t.description, t.owner_user_id::text,
		       COALESCE(member_counts.member_count, 0)::int,
		       s.id::text, s.name, s.slug, COALESCE(s.city, ''), COALESCE(s.state, ''),
		       COALESCE(
		           array_agg(g.id::text ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::text[]
		       ),
		       COALESCE(
		           array_agg(g.name ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::text[]
		       ),
		       COALESCE(
		           array_agg(g.slug ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::text[]
		       ),
		       COALESCE(
		           array_agg(g.is_active AND EXISTS(SELECT 1 FROM game_covers gc WHERE gc.game_id = g.id)
		                     ORDER BY g.name, g.id::text) FILTER (WHERE g.id IS NOT NULL),
		           ARRAY[]::boolean[]
		       ),
		       viewer_membership.role
		FROM team_members viewer_membership
		JOIN teams t ON t.id = viewer_membership.team_id
		LEFT JOIN schools s ON s.id = t.school_id
		LEFT JOIN team_games tg ON tg.team_id = t.id
		LEFT JOIN games g ON g.id = tg.game_id AND g.deleted_at IS NULL
		LEFT JOIN LATERAL (
			SELECT COUNT(*) AS member_count
			FROM team_members m
			WHERE m.team_id = t.id
			  AND m.deleted_at IS NULL
		) member_counts ON TRUE
		WHERE ` + whereClause + `
		GROUP BY t.id, t.created_at, t.name, t.slug, t.description, t.owner_user_id,
		         s.id, s.name, s.slug, s.city, s.state, member_counts.member_count,
		         viewer_membership.role, viewer_membership.created_at
	` + tailClause
}

type schoolExistenceChecker interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type teamQueryer interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func (r *PostgresRepository) createNoRowsError(ctx context.Context, checker schoolExistenceChecker, schoolID string, idempotencyKey string) error {
	if idempotencyKey != "" {
		var keyTaken bool
		if err := checker.QueryRow(ctx, `
			SELECT EXISTS (SELECT 1 FROM teams WHERE idempotency_key = $1::uuid)
		`, idempotencyKey).Scan(&keyTaken); err != nil {
			return fmt.Errorf("check team idempotency key: %w", err)
		}
		if keyTaken {
			return errIdempotencyKeyTaken
		}
	}
	schoolID = strings.TrimSpace(schoolID)
	if schoolID == "" {
		return ErrSlugUnavailable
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
	`, schoolID).Scan(&schoolExists); err != nil {
		return fmt.Errorf("check team school: %w", err)
	}
	if !schoolExists {
		return ErrSchoolNotFound
	}
	return ErrSlugUnavailable
}

// teamForIdempotencyKey returns the team an earlier request created with key.
// The key must belong to the same owner and the team must still exist.
func (r *PostgresRepository) teamForIdempotencyKey(ctx context.Context, key string, ownerUserID string) (Team, error) {
	var slug string
	var replayable bool
	err := r.pool.QueryRow(ctx, `
		SELECT slug, owner_user_id = $2::uuid AND deleted_at IS NULL
		FROM teams
		WHERE idempotency_key = $1::uuid
	`, key, ownerUserID).Scan(&slug, &replayable)
	if errors.Is(err, pgx.ErrNoRows) {
		return Team{}, ErrIdempotencyKeyReused
	}
	if err != nil {
		return Team{}, fmt.Errorf("load team by idempotency key: %w", err)
	}
	if !replayable {
		return Team{}, ErrIdempotencyKeyReused
	}
	return r.GetBySlug(ctx, slug)
}

func (r *PostgresRepository) teamIDBySlug(ctx context.Context, slug string) (string, error) {
	var teamID string
	err := r.pool.QueryRow(ctx, `
		SELECT id::text
		FROM teams
		WHERE slug = $1
		  AND deleted_at IS NULL
	`, strings.TrimSpace(slug)).Scan(&teamID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrTeamNotFound
	}
	if err != nil {
		return "", fmt.Errorf("get team id by slug: %w", err)
	}
	return teamID, nil
}

func (r *PostgresRepository) teamIDForOwner(ctx context.Context, queryer teamQueryer, slug string, ownerUserID string) (string, error) {
	var teamID string
	err := queryer.QueryRow(ctx, `
		SELECT id::text
		FROM teams
		WHERE slug = $1
		  AND owner_user_id = $2::uuid
		  AND deleted_at IS NULL
		FOR UPDATE
	`, strings.TrimSpace(slug), strings.TrimSpace(ownerUserID)).Scan(&teamID)
	if err == nil {
		return teamID, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return "", fmt.Errorf("get team owner: %w", err)
	}

	exists, err := teamExistsBySlug(ctx, queryer, slug)
	if err != nil {
		return "", err
	}
	if !exists {
		return "", ErrTeamNotFound
	}
	return "", ErrNotTeamOwner
}

func teamExistsBySlug(ctx context.Context, queryer teamQueryer, slug string) (bool, error) {
	var exists bool
	if err := queryer.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1
			FROM teams
			WHERE slug = $1
			  AND deleted_at IS NULL
		)
	`, strings.TrimSpace(slug)).Scan(&exists); err != nil {
		return false, fmt.Errorf("check team exists: %w", err)
	}
	return exists, nil
}

func activeMemberRole(ctx context.Context, queryer teamQueryer, teamID string, userID string) (string, error) {
	var role string
	err := queryer.QueryRow(ctx, `
		SELECT m.role
		FROM team_members m
		JOIN users u ON u.id = m.user_id
		WHERE m.team_id = $1::uuid
		  AND m.user_id = $2::uuid
		  AND m.deleted_at IS NULL
		  AND u.deleted_at IS NULL
		  AND u.account_status = 'active'
	`, strings.TrimSpace(teamID), strings.TrimSpace(userID)).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrTeamMemberNotFound
	}
	if err != nil {
		return "", fmt.Errorf("get team member role: %w", err)
	}
	return role, nil
}

func (r *PostgresRepository) teamForViewer(ctx context.Context, slug string, userID string) (Team, error) {
	team, err := r.GetBySlug(ctx, slug)
	if err != nil {
		return Team{}, err
	}
	role, err := r.MembershipRole(ctx, slug, userID)
	if err != nil {
		return Team{}, err
	}
	if role == "" {
		return team, nil
	}
	team.ViewerRole = &role
	if role == RoleOwner {
		members, err := r.ListMembers(ctx, slug)
		if err != nil {
			return Team{}, err
		}
		team.Members = members
	}
	return team, nil
}

func insertTeamGames(ctx context.Context, tx teamGameInserter, teamID string, gameIDs []string) (int, error) {
	rows, err := tx.Query(ctx, `
		INSERT INTO team_games (team_id, game_id)
		SELECT $1::uuid, g.id
		FROM games g
		WHERE g.id::text = ANY($2)
		  AND g.deleted_at IS NULL AND (g.is_active = TRUE OR g.user_submitted)
		ON CONFLICT (team_id, game_id) DO NOTHING
		RETURNING game_id::text
	`, teamID, gameIDs)
	if err != nil {
		return 0, fmt.Errorf("insert team games: %w", err)
	}
	defer rows.Close()

	count := 0
	for rows.Next() {
		var gameID string
		if err := rows.Scan(&gameID); err != nil {
			return 0, fmt.Errorf("scan inserted team game: %w", err)
		}
		count++
	}
	if err := rows.Err(); err != nil {
		return 0, fmt.Errorf("iterate inserted team games: %w", err)
	}
	return count, nil
}

func normalizeCreateParams(params CreateParams) CreateParams {
	params.Name = strings.TrimSpace(params.Name)
	params.Description = strings.TrimSpace(params.Description)
	params.OwnerUserID = strings.TrimSpace(params.OwnerUserID)
	params.SchoolID = strings.TrimSpace(params.SchoolID)
	params.GameIDs = normalizeIDs(params.GameIDs)
	params.PasswordHash = strings.TrimSpace(params.PasswordHash)
	params.IdempotencyKey = strings.TrimSpace(params.IdempotencyKey)
	return params
}

func normalizeIDs(values []string) []string {
	result := make([]string, 0, len(values))
	seen := make(map[string]struct{}, len(values))
	for _, value := range values {
		trimmed := strings.TrimSpace(value)
		if trimmed == "" {
			continue
		}
		if _, ok := seen[trimmed]; ok {
			continue
		}
		seen[trimmed] = struct{}{}
		result = append(result, trimmed)
	}
	return result
}
