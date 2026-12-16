// Package schools provides the school catalog and follow operations.
package schools

import (
	"context"
	"fmt"
	"strings"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/jackc/pgx/v5/pgxpool"
)

// School is a catalog school as the public API reports it.
type School struct {
	ID     string `json:"id"`
	UnitID *int64 `json:"unitid,omitempty"`
	Name   string `json:"name"`
	Alias  string `json:"alias,omitempty"`
	// ShortName is the name an admin chose to show beside Name. Alias is for
	// search and may list several names.
	ShortName    string   `json:"short_name,omitempty"`
	Slug         string   `json:"slug"`
	City         string   `json:"city,omitempty"`
	State        string   `json:"state,omitempty"`
	Zip          string   `json:"zip,omitempty"`
	WebsiteURL   string   `json:"website_url,omitempty"`
	Latitude     *float64 `json:"latitude,omitempty"`
	Longitude    *float64 `json:"longitude,omitempty"`
	IsMainCampus bool     `json:"is_main_campus"`
	NumBranches  int      `json:"num_branches"`
	LogoURL      string   `json:"logo_url,omitempty"`
}

// ListParams filters and pages the catalog. Query matches name or alias and
// State matches the state code exactly.
type ListParams struct {
	Query  string
	State  string
	Limit  int
	Offset int
}

// Repository reads the active school catalog.
type Repository interface {
	List(ctx context.Context, params ListParams) ([]School, error)
	GetByID(ctx context.Context, id string) (School, error)
	GetBySlug(ctx context.Context, slug string) (School, error)
	ExistsActive(ctx context.Context, id string) (bool, error)
}

// FollowRepository stores which schools a user follows.
type FollowRepository interface {
	Follow(ctx context.Context, userID string, schoolID string) error
	Unfollow(ctx context.Context, userID string, schoolID string) error
	IsFollowing(ctx context.Context, userID string, schoolID string) (bool, error)
	ListFollowed(ctx context.Context, userID string) ([]School, error)
}

// ErrSchoolNotFound indicates that an active school does not exist.
var ErrSchoolNotFound = apperror.New(apperror.KindNotFound, "school_not_found", "school not found")

// NormalizeListParams applies the catalog's pagination and filter defaults.
func NormalizeListParams(params ListParams) ListParams {
	// HTTP list handlers may request one lookahead row beyond the public
	// 100-record maximum to calculate has_more without a count query.
	if params.Limit < 1 || params.Limit > 101 {
		params.Limit = 25
	}
	if params.Offset < 0 {
		params.Offset = 0
	}
	params.Query = strings.TrimSpace(params.Query)
	params.State = strings.ToUpper(strings.TrimSpace(params.State))
	return params
}

// PostgresRepository is the PostgreSQL-backed school store.
type PostgresRepository struct {
	pool *pgxpool.Pool
}

const schoolColumns = `
	s.id::text, s.unitid, s.name, COALESCE(s.alias, ''), s.slug,
	COALESCE(s.city, ''), COALESCE(s.state, ''), COALESCE(s.zip, ''),
	COALESCE(s.website_url, ''), s.latitude, s.longitude,
	s.is_main_campus, s.num_branches, COALESCE(s.logo_url, ''),
	COALESCE(s.short_name, '')
`

type schoolScanner interface {
	Scan(dest ...any) error
}

// NewPostgresRepository returns a repository that reads and writes through pool.
func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{pool: pool}
}

// List returns active schools in name, city, and ID order. With a query,
// schools whose name starts with it come first, then those whose alias does,
// then those with a word that starts with it, then the rest; within each,
// main campuses lead.
// Alphabetical order alone put "Empire Beauty School-Lehigh Valley" above
// "Lehigh University" and led people to pick the wrong school at signup.
func (r *PostgresRepository) List(ctx context.Context, params ListParams) ([]School, error) {
	params = NormalizeListParams(params)
	rows, err := r.pool.Query(ctx, `
		SELECT `+schoolColumns+`
		FROM schools s
		WHERE s.deleted_at IS NULL AND s.is_active = TRUE
		  AND ($1 = '' OR s.name ILIKE '%' || $1 || '%' OR COALESCE(s.alias, '') ILIKE '%' || $1 || '%')
		  AND ($2 = '' OR s.state = $2)
		ORDER BY
		  CASE
		    WHEN $1 = '' THEN 0
		    WHEN s.name ILIKE $1 || '%' THEN 0
		    WHEN COALESCE(s.alias, '') ILIKE $1 || '%' THEN 1
		    WHEN translate(' ' || s.name || ' ' || COALESCE(s.alias, ''), '-,/()', '     ') ILIKE '% ' || $1 || '%' THEN 2
		    ELSE 3
		  END,
		  ($1 <> '' AND NOT s.is_main_campus),
		  s.name, s.city, s.id
		LIMIT $3 OFFSET $4
	`, params.Query, params.State, params.Limit, params.Offset)
	if err != nil {
		return nil, fmt.Errorf("list schools: %w", err)
	}
	defer rows.Close()

	result := make([]School, 0, params.Limit)
	for rows.Next() {
		school, err := scanSchool(rows)
		if err != nil {
			return nil, fmt.Errorf("scan school: %w", err)
		}
		result = append(result, school)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate schools: %w", err)
	}
	return result, nil
}

// Count returns how many active schools List matches for params' filters.
func (r *PostgresRepository) Count(ctx context.Context, params ListParams) (int, error) {
	params = NormalizeListParams(params)
	var count int
	if err := r.pool.QueryRow(ctx, `
		SELECT COUNT(*)
		FROM schools s
		WHERE s.deleted_at IS NULL AND s.is_active = TRUE
		  AND ($1 = '' OR s.name ILIKE '%' || $1 || '%' OR COALESCE(s.alias, '') ILIKE '%' || $1 || '%')
		  AND ($2 = '' OR s.state = $2)
	`, params.Query, params.State).Scan(&count); err != nil {
		return 0, fmt.Errorf("count schools: %w", err)
	}
	return count, nil
}

// MaximumPopularLimit bounds how many popular schools one read returns.
const MaximumPopularLimit = 50

// ListPopular returns the most active active schools, most active first. A
// school's activity is its active member accounts plus the public events it
// hosts, both counted as they stand. Ties go to the school with more members,
// then to name order, so the ranking is stable. Schools with no activity are
// left out, so the list is empty until the site has any.
func (r *PostgresRepository) ListPopular(ctx context.Context, limit int) ([]School, error) {
	if limit < 1 || limit > MaximumPopularLimit {
		limit = 6
	}
	rows, err := r.pool.Query(ctx, `
		SELECT `+schoolColumns+`
		FROM schools s
		JOIN (
			SELECT school_id, SUM(members + events) AS activity, SUM(members) AS members
			FROM (
				SELECT home_school_id AS school_id, COUNT(*) AS members, 0 AS events
				FROM users
				WHERE deleted_at IS NULL AND account_status = 'active'
				GROUP BY home_school_id
				UNION ALL
				SELECT host_school_id AS school_id, 0 AS members, COUNT(*) AS events
				FROM events
				WHERE deleted_at IS NULL AND visibility = 'public'
				GROUP BY host_school_id
			) counted
			GROUP BY school_id
		) a ON a.school_id = s.id
		WHERE s.deleted_at IS NULL AND s.is_active = TRUE
		ORDER BY a.activity DESC, a.members DESC, s.name, s.city, s.id
		LIMIT $1
	`, limit)
	if err != nil {
		return nil, fmt.Errorf("list popular schools: %w", err)
	}
	defer rows.Close()

	result := make([]School, 0, limit)
	for rows.Next() {
		school, err := scanSchool(rows)
		if err != nil {
			return nil, fmt.Errorf("scan popular school: %w", err)
		}
		result = append(result, school)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate popular schools: %w", err)
	}
	return result, nil
}

// GetByID returns the active school with the given ID, or a no-rows error.
func (r *PostgresRepository) GetByID(ctx context.Context, id string) (School, error) {
	return r.find(ctx, "s.id = $1::uuid", id)
}

// GetBySlug returns the active school with the given slug, or a no-rows error.
func (r *PostgresRepository) GetBySlug(ctx context.Context, slug string) (School, error) {
	return r.find(ctx, "s.slug = $1", strings.TrimSpace(slug))
}

func (r *PostgresRepository) find(ctx context.Context, predicate string, arg any) (School, error) {
	return scanSchool(r.pool.QueryRow(ctx, `
		SELECT `+schoolColumns+`
		FROM schools s
		WHERE `+predicate+` AND s.deleted_at IS NULL AND s.is_active = TRUE
	`, arg))
}

// ExistsActive reports whether id names an active, undeleted school.
func (r *PostgresRepository) ExistsActive(ctx context.Context, id string) (bool, error) {
	var exists bool
	err := r.pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM schools
			WHERE id = $1::uuid AND deleted_at IS NULL AND is_active = TRUE
		)
	`, id).Scan(&exists)
	return exists, err
}

// Follow records that the user follows the school, restoring an earlier
// unfollow. It returns ErrSchoolNotFound when the school is not active.
func (r *PostgresRepository) Follow(ctx context.Context, userID string, schoolID string) error {
	tag, err := r.pool.Exec(ctx, `
		INSERT INTO user_school_follows (user_id, school_id)
		SELECT $1::uuid, id
		FROM schools
		WHERE id = $2::uuid AND deleted_at IS NULL AND is_active = TRUE
		ON CONFLICT (user_id, school_id)
		DO UPDATE SET deleted_at = NULL, updated_at = NOW()
	`, userID, schoolID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrSchoolNotFound
	}
	return nil
}

// Unfollow ends the user's follow of the school. Unfollowing a school the user
// does not follow is not an error.
func (r *PostgresRepository) Unfollow(ctx context.Context, userID string, schoolID string) error {
	_, err := r.pool.Exec(ctx, `
		UPDATE user_school_follows
		SET deleted_at = NOW()
		WHERE user_id = $1::uuid AND school_id = $2::uuid AND deleted_at IS NULL
	`, userID, schoolID)
	return err
}

// IsFollowing reports whether the user currently follows the school.
func (r *PostgresRepository) IsFollowing(ctx context.Context, userID string, schoolID string) (bool, error) {
	var following bool
	err := r.pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM user_school_follows
			WHERE user_id = $1::uuid AND school_id = $2::uuid AND deleted_at IS NULL
		)
	`, userID, schoolID).Scan(&following)
	return following, err
}

// ListFollowed returns the active schools the user follows, ordered by name.
func (r *PostgresRepository) ListFollowed(ctx context.Context, userID string) ([]School, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT `+schoolColumns+`
		FROM user_school_follows f
		JOIN schools s ON s.id = f.school_id
		WHERE f.user_id = $1::uuid
		  AND f.deleted_at IS NULL
		  AND s.deleted_at IS NULL
		  AND s.is_active = TRUE
		ORDER BY s.name, s.city, s.id
	`, userID)
	if err != nil {
		return nil, fmt.Errorf("list followed schools: %w", err)
	}
	defer rows.Close()

	result := make([]School, 0)
	for rows.Next() {
		school, err := scanSchool(rows)
		if err != nil {
			return nil, fmt.Errorf("scan followed school: %w", err)
		}
		result = append(result, school)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate followed schools: %w", err)
	}
	return result, nil
}

func scanSchool(scanner schoolScanner) (School, error) {
	var school School
	err := scanner.Scan(
		&school.ID, &school.UnitID, &school.Name, &school.Alias, &school.Slug,
		&school.City, &school.State, &school.Zip, &school.WebsiteURL,
		&school.Latitude, &school.Longitude, &school.IsMainCampus, &school.NumBranches,
		&school.LogoURL, &school.ShortName,
	)
	if err != nil {
		return School{}, err
	}
	return school, nil
}
