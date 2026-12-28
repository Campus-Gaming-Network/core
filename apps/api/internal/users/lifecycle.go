package users

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/emailoutbox"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/policies"
	"github.com/jackc/pgx/v5"
)

// CreateWithVerificationToken creates an account and its first email
// verification token as one unit. The profile is hydrated before commit so a
// returned error never hides a committed account.
func (r *PostgresRepository) CreateWithVerificationToken(ctx context.Context, params CreateParams, rawToken string, tokenHash []byte, expiresAt time.Time) (Profile, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Profile{}, fmt.Errorf("begin signup: %w", err)
	}
	defer tx.Rollback(ctx)

	timezone := params.Timezone
	if timezone == "" {
		timezone = "UTC"
	}

	var profile Profile
	err = tx.QueryRow(ctx, `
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

	if _, err := tx.Exec(ctx, `
		INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
		VALUES ($1::uuid, $2, $3)
	`, profile.ID, tokenHash, expiresAt); err != nil {
		return Profile{}, fmt.Errorf("create signup verification token: %w", err)
	}
	if err := policies.RecordAcceptances(ctx, tx, profile.ID, params.PolicyDocumentIDs, policies.SourceSignup, params.AgeConfirmedAt); err != nil {
		return Profile{}, err
	}
	if err := emailoutbox.Enqueue(ctx, tx, emailoutbox.Intent{
		Kind:           emailoutbox.KindAccountVerification,
		Recipient:      profile.Email,
		Payload:        map[string]string{"token": rawToken, "user_id": profile.ID},
		IdempotencyKey: emailoutbox.TokenKey(emailoutbox.KindAccountVerification, tokenHash),
	}); err != nil {
		return Profile{}, fmt.Errorf("enqueue signup verification email: %w", err)
	}

	profile, err = profileWithAssociations(ctx, tx, profile)
	if err != nil {
		return Profile{}, fmt.Errorf("hydrate signup profile: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Profile{}, fmt.Errorf("commit signup: %w", err)
	}
	return profile, nil
}

// EnqueueSignupAttemptNotice queues the email that tells an account's owner
// someone tried to sign up with their address. tokenHash is the unused token of
// that signup and only makes the message's idempotency key unique.
func (r *PostgresRepository) EnqueueSignupAttemptNotice(ctx context.Context, email string, tokenHash []byte) error {
	return emailoutbox.Enqueue(ctx, r.pool, emailoutbox.Intent{
		Kind:           emailoutbox.KindSignupAttemptNotice,
		Recipient:      NormalizeEmail(email),
		Payload:        map[string]string{},
		IdempotencyKey: emailoutbox.TokenKey(emailoutbox.KindSignupAttemptNotice, tokenHash),
	})
}

// VerifyEmailByToken consumes a live token and applies the corresponding
// account verification transition in one transaction. Deleted and suspended
// users deliberately look the same as invalid or expired tokens.
func (r *PostgresRepository) VerifyEmailByToken(ctx context.Context, tokenHash []byte, now time.Time) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin email verification: %w", err)
	}
	defer tx.Rollback(ctx)

	var userID string
	var email string
	var currentLevel string
	err = tx.QueryRow(ctx, `
		SELECT t.user_id::text, u.email::text, u.verification_level
		FROM email_verification_tokens t
		JOIN users u ON u.id = t.user_id
		WHERE t.token_hash = $1
		  AND t.consumed_at IS NULL
		  AND t.deleted_at IS NULL
		  AND t.expires_at > $2
		  AND u.deleted_at IS NULL
		  AND u.account_status = 'active'
		FOR UPDATE OF t, u
	`, tokenHash, now).Scan(&userID, &email, &currentLevel)
	if err != nil {
		return err
	}

	nextLevel := VerificationLevelAfterEmailVerification(email, currentLevel)
	commandTag, err := tx.Exec(ctx, `
		UPDATE users
		SET email_verified_at = COALESCE(email_verified_at, $2),
		    verification_level = $3
		WHERE id = $1::uuid
		  AND deleted_at IS NULL
		  AND account_status = 'active'
	`, userID, now, nextLevel)
	if err != nil {
		return fmt.Errorf("verify user email: %w", err)
	}
	if commandTag.RowsAffected() != 1 {
		return pgx.ErrNoRows
	}

	commandTag, err = tx.Exec(ctx, `
		UPDATE email_verification_tokens
		SET consumed_at = $2
		WHERE token_hash = $1
		  AND consumed_at IS NULL
		  AND deleted_at IS NULL
		  AND expires_at > $2
	`, tokenHash, now)
	if err != nil {
		return fmt.Errorf("consume verification token: %w", err)
	}
	if commandTag.RowsAffected() != 1 {
		return pgx.ErrNoRows
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit email verification: %w", err)
	}
	return nil
}

// UpdateProfileWithSocialLinks applies all user-editable profile fields and
// replaces the social-link collection as one unit.
func (r *PostgresRepository) UpdateProfileWithSocialLinks(ctx context.Context, id string, update ProfileUpdate, links []SocialLink) (Profile, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Profile{}, fmt.Errorf("begin profile update: %w", err)
	}
	defer tx.Rollback(ctx)

	var profile Profile
	err = tx.QueryRow(ctx, `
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

	if _, err := tx.Exec(ctx, `
		UPDATE user_social_links
		SET deleted_at = NOW()
		WHERE user_id = $1::uuid AND deleted_at IS NULL
	`, id); err != nil {
		return Profile{}, fmt.Errorf("archive social links: %w", err)
	}

	if err := insertSocialLinks(ctx, tx, id, links); err != nil {
		return Profile{}, err
	}

	profile, err = profileWithAssociations(ctx, tx, profile)
	if err != nil {
		return Profile{}, fmt.Errorf("hydrate updated profile: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Profile{}, fmt.Errorf("commit profile update: %w", err)
	}
	return profile, nil
}
