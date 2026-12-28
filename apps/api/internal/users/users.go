// Package users provides profile, account, and social-link operations.
package users

import (
	"context"
	"errors"
	"fmt"
	"net/mail"
	"net/url"
	"regexp"
	"strings"
	"time"
	_ "time/tzdata"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/policies"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/safety"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

var ErrDuplicateEmail = apperror.New(
	apperror.KindConflict,
	"email_already_registered",
	"email is already registered",
)

type Profile struct {
	ID                string       `json:"id"`
	PublicID          string       `json:"public_id"`
	Email             string       `json:"email"`
	EmailVerifiedAt   *time.Time   `json:"email_verified_at,omitempty"`
	VerificationLevel string       `json:"verification_level"`
	Name              string       `json:"name"`
	Bio               string       `json:"bio,omitempty"`
	Timezone          string       `json:"timezone"`
	HomeSchoolID      string       `json:"home_school_id,omitempty"`
	HomeSchool        *HomeSchool  `json:"home_school,omitempty"`
	SocialLinks       []SocialLink `json:"social_links,omitempty"`
	RoleIndicators    []string     `json:"role_indicators,omitempty"`
	// ShowInLists is false when the person has opted out of the people lists
	// on event, school, and team pages. It is private: PublicProfile omits it.
	ShowInLists bool `json:"show_in_lists"`
}

type PublicProfile struct {
	ID                string       `json:"id"`
	PublicID          string       `json:"public_id"`
	Name              string       `json:"name"`
	Bio               string       `json:"bio,omitempty"`
	VerificationLevel string       `json:"verification_level"`
	HomeSchoolID      string       `json:"home_school_id,omitempty"`
	HomeSchool        *HomeSchool  `json:"home_school,omitempty"`
	SocialLinks       []SocialLink `json:"social_links,omitempty"`
	RoleIndicators    []string     `json:"role_indicators,omitempty"`
}

type HomeSchool struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Slug  string `json:"slug"`
	City  string `json:"city,omitempty"`
	State string `json:"state,omitempty"`
}

// The kinds of social link. A URL link points at a page. A Discord link is a
// username, which has no page to link to.
const (
	SocialLinkKindURL     = "url"
	SocialLinkKindDiscord = "discord"
)

// DiscordSocialLinkLabel is the label every Discord link carries.
const DiscordSocialLinkLabel = "Discord"

// SocialLink is one entry in a profile's links. A URL link sets URL and a
// Discord link sets Username; the other field is empty.
type SocialLink struct {
	ID       string `json:"id,omitempty"`
	Kind     string `json:"kind"`
	Label    string `json:"label"`
	URL      string `json:"url,omitempty"`
	Username string `json:"username,omitempty"`
}

type Credentials struct {
	Profile      Profile
	PasswordHash string
	// Suspended is true for an account an operator suspended. The lookup
	// returns it so login can tell a user who knows the password why they
	// cannot sign in; nothing else may treat it as an active account.
	Suspended bool
}

type SignupInput struct {
	Email        string
	Password     string
	Name         string
	HomeSchoolID string
	// NoHomeSchool is the person saying they are not at a school. Signup needs
	// it or HomeSchoolID, so nobody skips the school by accident.
	NoHomeSchool bool
	AgeConfirmed bool
	Timezone     string
	// Policies is what the person says they were shown and accepted. The
	// account service resolves it against the published versions.
	Policies policies.Claim
}

type CreateParams struct {
	Email          string
	PasswordHash   string
	Name           string
	HomeSchoolID   string // empty for an account without a school
	AgeConfirmedAt time.Time
	Timezone       string
	// PolicyDocumentIDs are the published Terms and Privacy versions accepted
	// at signup. They are recorded in the same transaction as the account.
	PolicyDocumentIDs []string
}

type ProfileUpdate struct {
	Name        string
	Bio         string
	Timezone    string
	ShowInLists bool
}

type Repository interface {
	Create(ctx context.Context, params CreateParams) (Profile, error)
	FindByID(ctx context.Context, id string) (Profile, error)
	FindByPublicID(ctx context.Context, publicID string) (Profile, error)
	FindByEmail(ctx context.Context, email string) (Profile, error)
	UpdateProfile(ctx context.Context, id string, update ProfileUpdate) (Profile, error)
}

// AccountLifecycleRepository is the narrow unit-of-work boundary for account
// use cases that must commit several related rows together.
type AccountLifecycleRepository interface {
	CreateWithVerificationToken(ctx context.Context, params CreateParams, rawToken string, tokenHash []byte, expiresAt time.Time) (Profile, error)
	EnqueueSignupAttemptNotice(ctx context.Context, email string, tokenHash []byte) error
	VerifyEmailByToken(ctx context.Context, tokenHash []byte, now time.Time) error
	UpdateProfileWithSocialLinks(ctx context.Context, id string, update ProfileUpdate, links []SocialLink) (Profile, error)
}

type AccountRepository interface {
	Repository
	AccountLifecycleRepository
	FindCredentialsByEmail(ctx context.Context, email string) (Credentials, error)
	MarkEmailVerified(ctx context.Context, id string) error
	UpdatePassword(ctx context.Context, id string, passwordHash string) error
	ReplaceSocialLinks(ctx context.Context, id string, links []SocialLink) error
	DeleteAccount(ctx context.Context, id string) error
}

func (p Profile) Public() PublicProfile {
	return PublicProfile{
		ID:                p.ID,
		PublicID:          p.PublicID,
		Name:              p.Name,
		Bio:               p.Bio,
		VerificationLevel: p.VerificationLevel,
		HomeSchoolID:      p.HomeSchoolID,
		HomeSchool:        p.HomeSchool,
		SocialLinks:       p.SocialLinks,
		RoleIndicators:    p.RoleIndicators,
	}
}

// publicIDAlphabet is base58: digits and letters without 0, O, I, and l.
const publicIDAlphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

// IsPublicID reports whether value has the form of a user public ID: ten
// base58 characters. Migration 000036 generates them.
func IsPublicID(value string) bool {
	if len(value) != 10 {
		return false
	}
	for _, character := range value {
		if !strings.ContainsRune(publicIDAlphabet, character) {
			return false
		}
	}
	return true
}

// NormalizeEmail trims and lowercases an email address.
func NormalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

func ValidateSignup(input SignupInput) error {
	email := NormalizeEmail(input.Email)
	if _, err := mail.ParseAddress(email); err != nil {
		return apperror.Validation("email must be valid")
	}
	if err := ValidatePassword(input.Password); err != nil {
		return err
	}
	if name := strings.TrimSpace(input.Name); name == "" || len(name) > 120 {
		return apperror.Validation("name is required and must be 120 characters or fewer")
	}
	if err := safety.ValidateCleanText("name", input.Name); err != nil {
		return err
	}
	hasHomeSchool := strings.TrimSpace(input.HomeSchoolID) != ""
	if !hasHomeSchool && !input.NoHomeSchool {
		return apperror.Validation("home school is required unless no_home_school is true")
	}
	if hasHomeSchool && input.NoHomeSchool {
		return apperror.Validation("home school must be empty when no_home_school is true")
	}
	if !input.AgeConfirmed {
		return apperror.Validation("18+ confirmation is required")
	}
	return policies.ValidateClaim(input.Policies)
}

func ValidateProfileUpdate(update ProfileUpdate, links []SocialLink) error {
	name := strings.TrimSpace(update.Name)
	if name == "" || len(name) > 120 {
		return apperror.Validation("name is required and must be 120 characters or fewer")
	}
	if err := safety.ValidateCleanText("name", name); err != nil {
		return err
	}
	if len(update.Bio) > 2000 {
		return apperror.Validation("bio must be 2,000 characters or fewer")
	}
	if err := safety.ValidateCleanText("bio", update.Bio); err != nil {
		return err
	}
	timezone := strings.TrimSpace(update.Timezone)
	if timezone == "" {
		return apperror.Validation("timezone is required")
	}
	if _, err := time.LoadLocation(timezone); err != nil {
		return apperror.Validation("timezone must be a valid IANA timezone")
	}
	if len(links) > 8 {
		return apperror.Validation("no more than 8 social links are allowed")
	}
	for _, link := range links {
		if label := strings.TrimSpace(link.Label); label == "" || len(label) > 40 {
			return apperror.Validation("social link labels are required and must be 40 characters or fewer")
		}
		switch link.Kind {
		case SocialLinkKindURL:
			if link.Username != "" {
				return apperror.Validation("a URL social link cannot have a username")
			}
			if len(link.URL) > 500 {
				return apperror.Validation("social link URLs must be 500 characters or fewer")
			}
			parsed, err := url.Parse(strings.TrimSpace(link.URL))
			if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") || parsed.Host == "" {
				return apperror.Validation("social link URLs must be valid HTTP or HTTPS URLs")
			}
		case SocialLinkKindDiscord:
			if link.URL != "" {
				return apperror.Validation("a Discord social link cannot have a URL")
			}
			if !discordUsernamePattern.MatchString(link.Username) || strings.Contains(link.Username, "..") {
				return apperror.Validation("Discord usernames must be 2 to 32 characters and use only lowercase letters, numbers, underscores, and periods, with no two periods in a row")
			}
		default:
			return apperror.Validation("social link kind must be url or discord")
		}
	}
	return nil
}

var discordUsernamePattern = regexp.MustCompile(`^[a-z0-9_.]{2,32}$`)

// NormalizeSocialLinks returns links in the form ValidateProfileUpdate checks
// and the repository stores. A link without a kind is a URL link. A Discord
// username loses a leading "@" and is lowercased, and its label is always
// "Discord".
func NormalizeSocialLinks(links []SocialLink) []SocialLink {
	normalized := make([]SocialLink, 0, len(links))
	for _, link := range links {
		link.Kind = strings.TrimSpace(link.Kind)
		link.Label = strings.TrimSpace(link.Label)
		link.URL = strings.TrimSpace(link.URL)
		link.Username = strings.TrimSpace(link.Username)
		switch link.Kind {
		case "":
			link.Kind = SocialLinkKindURL
		case SocialLinkKindDiscord:
			link.Label = DiscordSocialLinkLabel
			link.Username = strings.ToLower(strings.TrimPrefix(link.Username, "@"))
		}
		normalized = append(normalized, link)
	}
	return normalized
}

type PostgresRepository struct {
	pool *pgxpool.Pool
}

func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{pool: pool}
}

func (r *PostgresRepository) Create(ctx context.Context, params CreateParams) (Profile, error) {
	timezone := params.Timezone
	if timezone == "" {
		timezone = "UTC"
	}

	var profile Profile
	err := r.pool.QueryRow(ctx, `
		INSERT INTO users (email, password_hash, name, timezone, home_school_id, age_confirmed_at)
		VALUES ($1, $2, $3, $4, NULLIF($5, '')::uuid, $6)
		RETURNING id::text, public_id, email::text, email_verified_at, verification_level,
		          name, COALESCE(bio, ''), timezone, COALESCE(home_school_id::text, ''), show_in_lists
	`, NormalizeEmail(params.Email), params.PasswordHash, strings.TrimSpace(params.Name), timezone, params.HomeSchoolID, params.AgeConfirmedAt).Scan(
		&profile.ID,
		&profile.PublicID,
		&profile.Email,
		&profile.EmailVerifiedAt,
		&profile.VerificationLevel,
		&profile.Name,
		&profile.Bio,
		&profile.Timezone,
		&profile.HomeSchoolID,
		&profile.ShowInLists,
	)
	if err != nil {
		if IsDuplicateEmail(err) {
			return Profile{}, apperror.Wrap(apperror.KindConflict, "email_already_registered", err)
		}
		return Profile{}, fmt.Errorf("create user: %w", err)
	}
	return profileWithAssociations(ctx, r.pool, profile)
}

func (r *PostgresRepository) FindByID(ctx context.Context, id string) (Profile, error) {
	return r.find(ctx, `u.id = $1::uuid`, id)
}

// FindByPublicID returns the active user whose public ID is publicID.
func (r *PostgresRepository) FindByPublicID(ctx context.Context, publicID string) (Profile, error) {
	return r.find(ctx, `u.public_id = $1`, publicID)
}

func (r *PostgresRepository) FindByEmail(ctx context.Context, email string) (Profile, error) {
	return r.find(ctx, `u.email = $1`, NormalizeEmail(email))
}

func (r *PostgresRepository) find(ctx context.Context, predicate string, arg any) (Profile, error) {
	var profile Profile
	err := r.pool.QueryRow(ctx, `
		SELECT u.id::text, u.public_id, u.email::text, u.email_verified_at, u.verification_level,
		       u.name, COALESCE(u.bio, ''), u.timezone, COALESCE(u.home_school_id::text, ''), u.show_in_lists
		FROM users u
		WHERE `+predicate+`
		  AND u.deleted_at IS NULL
		  AND u.account_status = 'active'
	`, arg).Scan(
		&profile.ID,
		&profile.PublicID,
		&profile.Email,
		&profile.EmailVerifiedAt,
		&profile.VerificationLevel,
		&profile.Name,
		&profile.Bio,
		&profile.Timezone,
		&profile.HomeSchoolID,
		&profile.ShowInLists,
	)
	if err != nil {
		return Profile{}, err
	}
	return profileWithAssociations(ctx, r.pool, profile)
}

func (r *PostgresRepository) UpdateProfile(ctx context.Context, id string, update ProfileUpdate) (Profile, error) {
	var profile Profile
	err := r.pool.QueryRow(ctx, `
		UPDATE users
		SET name = $2, bio = NULLIF($3, ''), timezone = $4, show_in_lists = $5
		WHERE id = $1::uuid AND deleted_at IS NULL AND account_status = 'active'
		RETURNING id::text, public_id, email::text, email_verified_at, verification_level,
		          name, COALESCE(bio, ''), timezone, COALESCE(home_school_id::text, ''), show_in_lists
	`, id, strings.TrimSpace(update.Name), strings.TrimSpace(update.Bio), strings.TrimSpace(update.Timezone), update.ShowInLists).Scan(
		&profile.ID,
		&profile.PublicID,
		&profile.Email,
		&profile.EmailVerifiedAt,
		&profile.VerificationLevel,
		&profile.Name,
		&profile.Bio,
		&profile.Timezone,
		&profile.HomeSchoolID,
		&profile.ShowInLists,
	)
	if err != nil {
		if err == pgx.ErrNoRows {
			return Profile{}, pgx.ErrNoRows
		}
		return Profile{}, fmt.Errorf("update profile: %w", err)
	}
	return profileWithAssociations(ctx, r.pool, profile)
}

func (r *PostgresRepository) FindCredentialsByEmail(ctx context.Context, email string) (Credentials, error) {
	var credentials Credentials
	err := r.pool.QueryRow(ctx, `
		SELECT u.id::text, u.public_id, u.email::text, u.password_hash, u.email_verified_at,
		       u.verification_level, u.name, COALESCE(u.bio, ''), u.timezone,
		       COALESCE(u.home_school_id::text, ''), u.show_in_lists,
		       u.account_status = 'suspended'
		FROM users u
		WHERE u.email = $1
		  AND u.deleted_at IS NULL
		  AND u.account_status IN ('active', 'suspended')
	`, NormalizeEmail(email)).Scan(
		&credentials.Profile.ID,
		&credentials.Profile.PublicID,
		&credentials.Profile.Email,
		&credentials.PasswordHash,
		&credentials.Profile.EmailVerifiedAt,
		&credentials.Profile.VerificationLevel,
		&credentials.Profile.Name,
		&credentials.Profile.Bio,
		&credentials.Profile.Timezone,
		&credentials.Profile.HomeSchoolID,
		&credentials.Profile.ShowInLists,
		&credentials.Suspended,
	)
	if err != nil {
		return Credentials{}, err
	}
	profile, err := profileWithAssociations(ctx, r.pool, credentials.Profile)
	if err != nil {
		return Credentials{}, err
	}
	credentials.Profile = profile
	return credentials, nil
}

func (r *PostgresRepository) MarkEmailVerified(ctx context.Context, id string) error {
	_, err := r.pool.Exec(ctx, `
		UPDATE users
		SET email_verified_at = COALESCE(email_verified_at, NOW()),
		    verification_level = CASE
				WHEN verification_level = 'basic' THEN 'basic'
				ELSE verification_level
			END
		WHERE id = $1::uuid AND deleted_at IS NULL AND account_status = 'active'
	`, id)
	return err
}

func (r *PostgresRepository) UpdatePassword(ctx context.Context, id string, passwordHash string) error {
	_, err := r.pool.Exec(ctx, `
		UPDATE users
		SET password_hash = $2
		WHERE id = $1::uuid AND deleted_at IS NULL AND account_status = 'active'
	`, id, passwordHash)
	return err
}

func (r *PostgresRepository) ReplaceSocialLinks(ctx context.Context, id string, links []SocialLink) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin social links update: %w", err)
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `
		UPDATE user_social_links
		SET deleted_at = NOW()
		WHERE user_id = $1::uuid AND deleted_at IS NULL
	`, id); err != nil {
		return fmt.Errorf("archive social links: %w", err)
	}

	if err := insertSocialLinks(ctx, tx, id, links); err != nil {
		return err
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit social links update: %w", err)
	}
	return nil
}

// insertSocialLinks stores links in order. Each link holds a URL or a
// username, so the field its kind does not use is stored as NULL.
func insertSocialLinks(ctx context.Context, tx pgx.Tx, userID string, links []SocialLink) error {
	for index, link := range NormalizeSocialLinks(links) {
		if _, err := tx.Exec(ctx, `
			INSERT INTO user_social_links (user_id, kind, label, url, username, sort_order)
			VALUES ($1::uuid, $2, $3, NULLIF($4, ''), NULLIF($5, ''), $6)
		`, userID, link.Kind, link.Label, link.URL, link.Username, index); err != nil {
			return fmt.Errorf("insert social link: %w", err)
		}
	}
	return nil
}

type profileQueryer interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

func profileWithAssociations(ctx context.Context, queryer profileQueryer, profile Profile) (Profile, error) {
	if profile.HomeSchoolID != "" {
		homeSchool, err := getHomeSchool(ctx, queryer, profile.HomeSchoolID)
		if err != nil {
			return Profile{}, err
		}
		profile.HomeSchool = homeSchool
	}

	links, err := listSocialLinks(ctx, queryer, profile.ID)
	if err != nil {
		return Profile{}, err
	}
	profile.SocialLinks = links

	profile.RoleIndicators, err = listRoleIndicators(ctx, queryer, profile.ID, profile.VerificationLevel)
	if err != nil {
		return Profile{}, err
	}
	return profile, nil
}

// RoleIndicatorsSQL returns a SQL expression that lists a person's trust
// indicators as a text[], for the users row aliased userAlias. It is the
// set-based form of listRoleIndicators, so a list of people can show the same
// indicators as each person's profile without a query per person. The two must
// agree on which indicators exist and their order; a database test compares
// them.
func RoleIndicatorsSQL(userAlias string) string {
	return `ARRAY_REMOVE(ARRAY[
		CASE WHEN EXISTS (
			SELECT 1
			FROM school_admins role_sa
			WHERE role_sa.user_id = ` + userAlias + `.id AND role_sa.deleted_at IS NULL
		) THEN 'school_admin'::text END,
		CASE WHEN EXISTS (
			SELECT 1
			FROM site_role_grants role_sr
			WHERE role_sr.user_id = ` + userAlias + `.id
			  AND role_sr.role = 'site_admin'
			  AND role_sr.revoked_at IS NULL
		) THEN 'site_admin'::text END,
		CASE WHEN ` + userAlias + `.verification_level = 'staff_faculty' THEN 'staff_faculty'::text END
	], NULL::text)`
}

func (r *PostgresRepository) listRoleIndicators(ctx context.Context, userID string, verificationLevel string) ([]string, error) {
	return listRoleIndicators(ctx, r.pool, userID, verificationLevel)
}

func listRoleIndicators(ctx context.Context, queryer profileQueryer, userID string, verificationLevel string) ([]string, error) {
	rows, err := queryer.Query(ctx, `
		SELECT 'school_admin'
		WHERE EXISTS (
			SELECT 1
			FROM school_admins
			WHERE user_id = $1::uuid AND deleted_at IS NULL
		)
		UNION ALL
		SELECT 'site_admin'
		WHERE EXISTS (
			SELECT 1
			FROM site_role_grants
			WHERE user_id = $1::uuid AND role = 'site_admin' AND revoked_at IS NULL
		)
		UNION ALL
		SELECT 'staff_faculty'
		WHERE $2 = 'staff_faculty'
		ORDER BY 1
	`, userID, verificationLevel)
	if err != nil {
		return nil, fmt.Errorf("list role indicators: %w", err)
	}
	defer rows.Close()

	roles := make([]string, 0, 3)
	for rows.Next() {
		var role string
		if err := rows.Scan(&role); err != nil {
			return nil, fmt.Errorf("scan role indicator: %w", err)
		}
		roles = append(roles, role)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate role indicators: %w", err)
	}
	return roles, nil
}

func (r *PostgresRepository) getHomeSchool(ctx context.Context, id string) (*HomeSchool, error) {
	return getHomeSchool(ctx, r.pool, id)
}

func getHomeSchool(ctx context.Context, queryer profileQueryer, id string) (*HomeSchool, error) {
	var school HomeSchool
	err := queryer.QueryRow(ctx, `
		SELECT id::text, name, slug, COALESCE(city, ''), COALESCE(state, '')
		FROM schools
		WHERE id = $1::uuid AND deleted_at IS NULL
	`, id).Scan(&school.ID, &school.Name, &school.Slug, &school.City, &school.State)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get home school: %w", err)
	}
	return &school, nil
}

func (r *PostgresRepository) listSocialLinks(ctx context.Context, id string) ([]SocialLink, error) {
	return listSocialLinks(ctx, r.pool, id)
}

func listSocialLinks(ctx context.Context, queryer profileQueryer, id string) ([]SocialLink, error) {
	rows, err := queryer.Query(ctx, `
		SELECT id::text, kind, label, COALESCE(url, ''), COALESCE(username, '')
		FROM user_social_links
		WHERE user_id = $1::uuid AND deleted_at IS NULL
		ORDER BY sort_order, id
	`, id)
	if err != nil {
		return nil, fmt.Errorf("list social links: %w", err)
	}
	defer rows.Close()

	links := make([]SocialLink, 0)
	for rows.Next() {
		var link SocialLink
		if err := rows.Scan(&link.ID, &link.Kind, &link.Label, &link.URL, &link.Username); err != nil {
			return nil, fmt.Errorf("scan social link: %w", err)
		}
		links = append(links, link)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate social links: %w", err)
	}
	return links, nil
}

// IsDuplicateEmail reports whether err is a unique-email constraint violation.
func IsDuplicateEmail(err error) bool {
	if errors.Is(err, ErrDuplicateEmail) {
		return true
	}
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == "users_email_key"
}
