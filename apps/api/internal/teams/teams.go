// Package teams provides team management and membership operations.
package teams

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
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
// Team list orders.
const (
	// SortNewest lists the teams created most recently first.
	SortNewest = "newest"
	// SortName lists teams by slug, which follows the name.
	SortName = "name"
)

// MaximumListCount is the most matches CountPublic counts exactly; past it a
// list says "100+".
const MaximumListCount = 100

type ListParams struct {
	// Sort is SortNewest or SortName; anything else is SortNewest.
	Sort       string
	GameSlug   string
	SchoolSlug string
	Limit      int
	// After and Before page SortNewest; AfterKey and BeforeKey page SortName.
	After     *pagecursor.Cursor
	Before    *pagecursor.Cursor
	AfterKey  *pagecursor.KeyCursor
	BeforeKey *pagecursor.KeyCursor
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
	UpdateProfile(ctx context.Context, slug string, ownerUserID string, input ProfileInput) (Team, error)
	SetPassword(ctx context.Context, slug string, ownerUserID string, passwordHash string) error
	ListPublic(ctx context.Context, params ListParams) ([]Team, error)
	CountPublic(ctx context.Context, params ListParams) (count int, capped bool, err error)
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
	if params.Sort != SortName {
		params.Sort = SortNewest
	}
	if params.Limit < 1 || params.Limit > 101 {
		params.Limit = 25
	}
	return params
}

// ValidateCreateInput checks a create request without touching the database.
func ValidateCreateInput(input CreateInput) error {
	if err := ValidateProfileInput(ProfileInput{Name: input.Name, Description: input.Description, GameIDs: input.GameIDs}); err != nil {
		return err
	}
	if strings.TrimSpace(input.OwnerUserID) == "" {
		return apperror.Validation("owner user is required")
	}
	return ValidateJoinPassword(input.Password)
}

// ProfileInput is an owner's edit of a team's details. The slug, owner, and
// join password stay; an empty SchoolID makes the team independent.
type ProfileInput struct {
	Name        string
	Description string
	SchoolID    string
	GameIDs     []string
}

// ValidateProfileInput checks a team's details without touching the database.
func ValidateProfileInput(input ProfileInput) error {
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
	if len(input.GameIDs) == 0 {
		return apperror.Validation("at least one game is required")
	}
	for _, gameID := range input.GameIDs {
		if strings.TrimSpace(gameID) == "" {
			return apperror.Validation("game IDs must be valid")
		}
	}
	return nil
}

// ValidateJoinPassword checks a team's join password at create and reset.
func ValidateJoinPassword(password string) error {
	if len(strings.TrimSpace(password)) < 8 {
		return apperror.Validation("team join password must be at least 8 characters")
	}
	return nil
}

// slugSuffixLetters keeps a slug's suffix to letters and digits. The URL
// alphabet's "-" and "_" read as word breaks, and a suffix that began with "-"
// doubled the hyphen before it.
var slugSuffixLetters = strings.NewReplacer("-", "x", "_", "z")

// GenerateSlug returns the slugified name plus a short hash of the owner, the
// creation time, and the name, so equal names get distinct slugs.
func GenerateSlug(name string, ownerUserID string, createdAt time.Time) string {
	base := Slugify(name)
	hash := sha256.Sum256([]byte(strings.Join([]string{
		strings.TrimSpace(ownerUserID),
		createdAt.UTC().Format(time.RFC3339Nano),
		strings.TrimSpace(name),
	}, "|")))
	suffix := slugSuffixLetters.Replace(base64.RawURLEncoding.EncodeToString(hash[:])[:8])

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

// ListPublic returns teams, filtered by game or school, newest first or by
// name, using keyset pagination.
func (r *PostgresRepository) ListPublic(ctx context.Context, params ListParams) ([]Team, error) {
	params = NormalizeListParams(params)
	if (params.After != nil || params.AfterKey != nil) && (params.Before != nil || params.BeforeKey != nil) {
		return nil, pagecursor.ErrInvalid
	}

	whereClause, arguments := publicTeamFilter(params)
	order := "ORDER BY t.created_at DESC, t.id"
	backward := false
	switch params.Sort {
	case SortName:
		order = "ORDER BY t.slug, t.id"
		if params.AfterKey != nil {
			whereClause += fmt.Sprintf(" AND (t.slug, t.id) > ($%d, $%d::uuid)", len(arguments)+1, len(arguments)+2)
			arguments = append(arguments, params.AfterKey.Key, params.AfterKey.ID)
		}
		if params.BeforeKey != nil {
			whereClause += fmt.Sprintf(" AND (t.slug, t.id) < ($%d, $%d::uuid)", len(arguments)+1, len(arguments)+2)
			arguments = append(arguments, params.BeforeKey.Key, params.BeforeKey.ID)
			order = "ORDER BY t.slug DESC, t.id DESC"
			backward = true
		}
	default:
		if params.After != nil {
			whereClause += fmt.Sprintf(" AND (t.created_at < $%d OR (t.created_at = $%d AND t.id > $%d::uuid))", len(arguments)+1, len(arguments)+1, len(arguments)+2)
			arguments = append(arguments, params.After.Timestamp, params.After.ID)
		}
		if params.Before != nil {
			whereClause += fmt.Sprintf(" AND (t.created_at > $%d OR (t.created_at = $%d AND t.id < $%d::uuid))", len(arguments)+1, len(arguments)+1, len(arguments)+2)
			arguments = append(arguments, params.Before.Timestamp, params.Before.ID)
			order = "ORDER BY t.created_at, t.id DESC"
			backward = true
		}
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
	if backward {
		reverseTeams(result)
	}
	return result, nil
}

// CountPublic counts the teams ListPublic would list for params' filters,
// ignoring its cursors and limit, up to MaximumListCount. capped reports that
// more match.
func (r *PostgresRepository) CountPublic(ctx context.Context, params ListParams) (count int, capped bool, err error) {
	whereClause, arguments := publicTeamFilter(NormalizeListParams(params))
	arguments = append(arguments, MaximumListCount+1)
	if err := r.pool.QueryRow(ctx, fmt.Sprintf(`
		SELECT COUNT(*)
		FROM (
			SELECT 1
			FROM teams t
			LEFT JOIN schools s ON s.id = t.school_id
			WHERE %s
			LIMIT $%d
		) matches
	`, whereClause, len(arguments)), arguments...).Scan(&count); err != nil {
		return 0, false, fmt.Errorf("count teams: %w", err)
	}
	if count > MaximumListCount {
		return MaximumListCount, true, nil
	}
	return count, false, nil
}

func publicTeamFilter(params ListParams) (string, []any) {
	return `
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
	`, []any{params.GameSlug, params.SchoolSlug}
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

type teamGameInserter interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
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
