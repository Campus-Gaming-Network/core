// Package safety handles support tickets and user-submitted reports.
package safety

import (
	"context"
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"unicode"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrReportTargetNotFound = apperror.New(apperror.KindNotFound, "report_target_not_found", "report target not found")
	ErrCannotReportSelf     = apperror.New(apperror.KindValidation, "cannot_report_self", "cannot report self")
	// ErrIdempotencyKeyReused reports a key whose original record belongs to a
	// different submitter or target, or has since been deleted.
	ErrIdempotencyKeyReused = apperror.New(apperror.KindConflict, "idempotency_key_reused", "idempotency key was used by another request")
	// ErrReportAlreadyOpen reports that the reporter already has a report on
	// the same target that moderators have not finished.
	ErrReportAlreadyOpen = apperror.New(apperror.KindConflict, "report_already_open", "an earlier report on this target is still open")
)

const (
	ReportTargetEvent = "event"
	ReportTargetUser  = "user"
	ReportTargetTeam  = "team"
	ReportTargetClub  = "club"
)

var blockedTerms = map[string]struct{}{
	"ass": {}, "asshole": {}, "bastard": {}, "bitch": {}, "bullshit": {},
	"crap": {}, "cunt": {}, "damn": {}, "fag": {}, "fuck": {},
	"motherfucker": {}, "nigger": {}, "shit": {}, "slut": {}, "whore": {},
}

type SupportTicket struct {
	ID           string `json:"id"`
	ContactEmail string `json:"contact_email"`
	Status       string `json:"status"`
}

type SupportTicketInput struct {
	SubmitterUserID string
	ContactEmail    string
	Name            string
	Subject         string
	Message         string
	// IdempotencyKey is required by the HTTP API. A repeated key returns the
	// ticket the first request created instead of inserting another.
	IdempotencyKey string
}

type Report struct {
	ID         string `json:"id"`
	TargetType string `json:"target_type"`
	TargetID   string `json:"target_id"`
	Status     string `json:"status"`
}

type ReportInput struct {
	ReporterUserID string
	TargetType     string
	TargetID       string
	Reason         string
	// IdempotencyKey is required by the HTTP API. A repeated key returns the
	// report the first request created instead of inserting another.
	IdempotencyKey string
}

type Repository interface {
	CreateSupportTicket(ctx context.Context, input SupportTicketInput) (SupportTicket, error)
	ReportEvent(ctx context.Context, reporterUserID string, eventSlug string, reason string, idempotencyKey string) (Report, error)
	// ReportUser reports the active user whose public ID is targetPublicID.
	ReportUser(ctx context.Context, reporterUserID string, targetPublicID string, reason string, idempotencyKey string) (Report, error)
	ReportTeam(ctx context.Context, reporterUserID string, teamSlug string, reason string, idempotencyKey string) (Report, error)
	// ReportClub reports a published club.
	ReportClub(ctx context.Context, reporterUserID string, clubSlug string, reason string, idempotencyKey string) (Report, error)
}

type PostgresRepository struct {
	pool *pgxpool.Pool
}

func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{pool: pool}
}

func ValidateSupportTicket(input SupportTicketInput) error {
	if err := ValidateCleanText("name", input.Name); err != nil {
		return err
	}
	if err := ValidateCleanText("subject", input.Subject); err != nil {
		return err
	}
	if err := ValidateCleanText("message", input.Message); err != nil {
		return err
	}
	if _, err := mail.ParseAddress(strings.TrimSpace(input.ContactEmail)); err != nil {
		return apperror.Validation("contact email must be valid")
	}
	if len(strings.TrimSpace(input.Name)) > 120 {
		return apperror.Validation("name must be 120 characters or fewer")
	}
	if subject := strings.TrimSpace(input.Subject); subject == "" || len(subject) > 160 {
		return apperror.Validation("subject is required and must be 160 characters or fewer")
	}
	if message := strings.TrimSpace(input.Message); message == "" || len(message) > 5000 {
		return apperror.Validation("message is required and must be 5,000 characters or fewer")
	}
	return nil
}

func ValidateReport(input ReportInput) error {
	if err := ValidateCleanText("reason", input.Reason); err != nil {
		return err
	}
	if strings.TrimSpace(input.ReporterUserID) == "" {
		return apperror.Validation("reporter is required")
	}
	switch input.TargetType {
	case ReportTargetEvent, ReportTargetUser, ReportTargetTeam, ReportTargetClub:
	default:
		return apperror.Validation("report target type must be event, user, team, or club")
	}
	if strings.TrimSpace(input.TargetID) == "" {
		return apperror.Validation("report target is required")
	}
	if reason := strings.TrimSpace(input.Reason); reason == "" || len(reason) > 2000 {
		return apperror.Validation("reason is required and must be 2,000 characters or fewer")
	}
	return nil
}

// ContainsBlockedLanguage applies the launch content policy to user-authored
// text. It tokenizes on punctuation so ordinary words such as "class" do not
// match shorter blocked terms.
func ContainsBlockedLanguage(value string) bool {
	word := make([]rune, 0, len(value))
	for _, character := range strings.ToLower(value) {
		if unicode.IsLetter(character) || unicode.IsNumber(character) {
			word = append(word, character)
			continue
		}
		if len(word) > 0 {
			if _, blocked := blockedTerms[string(word)]; blocked {
				return true
			}
			word = word[:0]
		}
	}
	_, blocked := blockedTerms[string(word)]
	return blocked
}

func ValidateCleanText(field string, value string) error {
	if ContainsBlockedLanguage(value) {
		return apperror.Validation(fmt.Sprintf("%s contains language that is not allowed", field))
	}
	return nil
}

func (r *PostgresRepository) CreateSupportTicket(ctx context.Context, input SupportTicketInput) (SupportTicket, error) {
	input = normalizeSupportTicket(input)
	if err := ValidateSupportTicket(input); err != nil {
		return SupportTicket{}, err
	}

	var ticket SupportTicket
	err := r.pool.QueryRow(ctx, `
		INSERT INTO support_tickets (submitter_user_id, contact_email, name, subject, message, idempotency_key)
		VALUES (NULLIF($1, '')::uuid, $2, $3, $4, $5, NULLIF($6, '')::uuid)
		ON CONFLICT (idempotency_key) DO NOTHING
		RETURNING id::text, contact_email, status
	`, input.SubmitterUserID, input.ContactEmail, input.Name, input.Subject, input.Message, input.IdempotencyKey).Scan(
		&ticket.ID,
		&ticket.ContactEmail,
		&ticket.Status,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return r.supportTicketForIdempotencyKey(ctx, input)
	}
	if err != nil {
		return SupportTicket{}, fmt.Errorf("create support ticket: %w", err)
	}
	return ticket, nil
}

// supportTicketForIdempotencyKey returns the ticket an earlier request created
// with the input's key. The submitter and contact email must match.
func (r *PostgresRepository) supportTicketForIdempotencyKey(ctx context.Context, input SupportTicketInput) (SupportTicket, error) {
	var ticket SupportTicket
	var replayable bool
	err := r.pool.QueryRow(ctx, `
		SELECT id::text, contact_email, status,
		       submitter_user_id IS NOT DISTINCT FROM NULLIF($2, '')::uuid
		       AND contact_email = $3
		       AND deleted_at IS NULL
		FROM support_tickets
		WHERE idempotency_key = $1::uuid
	`, input.IdempotencyKey, input.SubmitterUserID, input.ContactEmail).Scan(
		&ticket.ID,
		&ticket.ContactEmail,
		&ticket.Status,
		&replayable,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return SupportTicket{}, ErrIdempotencyKeyReused
	}
	if err != nil {
		return SupportTicket{}, fmt.Errorf("load support ticket by idempotency key: %w", err)
	}
	if !replayable {
		return SupportTicket{}, ErrIdempotencyKeyReused
	}
	return ticket, nil
}

func (r *PostgresRepository) ReportEvent(ctx context.Context, reporterUserID string, eventSlug string, reason string, idempotencyKey string) (Report, error) {
	eventID, err := r.eventIDBySlug(ctx, eventSlug)
	if err != nil {
		return Report{}, err
	}
	return r.createReport(ctx, ReportInput{
		ReporterUserID: reporterUserID,
		TargetType:     ReportTargetEvent,
		TargetID:       eventID,
		Reason:         reason,
		IdempotencyKey: idempotencyKey,
	})
}

func (r *PostgresRepository) ReportUser(ctx context.Context, reporterUserID string, targetPublicID string, reason string, idempotencyKey string) (Report, error) {
	reporterUserID = strings.TrimSpace(reporterUserID)
	targetUserID, err := r.activeUserID(ctx, targetPublicID)
	if err != nil {
		return Report{}, err
	}
	if reporterUserID == targetUserID {
		return Report{}, ErrCannotReportSelf
	}
	return r.createReport(ctx, ReportInput{
		ReporterUserID: reporterUserID,
		TargetType:     ReportTargetUser,
		TargetID:       targetUserID,
		Reason:         reason,
		IdempotencyKey: idempotencyKey,
	})
}

// ReportTeam reports the team whose slug is teamSlug.
func (r *PostgresRepository) ReportTeam(ctx context.Context, reporterUserID string, teamSlug string, reason string, idempotencyKey string) (Report, error) {
	teamID, err := r.targetIDBySlug(ctx, `
		SELECT id::text FROM teams WHERE slug = $1 AND deleted_at IS NULL
	`, teamSlug)
	if err != nil {
		return Report{}, err
	}
	return r.createReport(ctx, ReportInput{
		ReporterUserID: reporterUserID,
		TargetType:     ReportTargetTeam,
		TargetID:       teamID,
		Reason:         reason,
		IdempotencyKey: idempotencyKey,
	})
}

// ReportClub reports the published club whose slug is clubSlug.
func (r *PostgresRepository) ReportClub(ctx context.Context, reporterUserID string, clubSlug string, reason string, idempotencyKey string) (Report, error) {
	clubID, err := r.targetIDBySlug(ctx, `
		SELECT id::text FROM clubs WHERE slug = $1 AND status = 'published' AND deleted_at IS NULL
	`, clubSlug)
	if err != nil {
		return Report{}, err
	}
	return r.createReport(ctx, ReportInput{
		ReporterUserID: reporterUserID,
		TargetType:     ReportTargetClub,
		TargetID:       clubID,
		Reason:         reason,
		IdempotencyKey: idempotencyKey,
	})
}

func (r *PostgresRepository) targetIDBySlug(ctx context.Context, query string, slug string) (string, error) {
	var id string
	err := r.pool.QueryRow(ctx, query, strings.TrimSpace(slug)).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrReportTargetNotFound
	}
	if err != nil {
		return "", fmt.Errorf("get report target: %w", err)
	}
	return id, nil
}

func (r *PostgresRepository) createReport(ctx context.Context, input ReportInput) (Report, error) {
	input = normalizeReport(input)
	if err := ValidateReport(input); err != nil {
		return Report{}, err
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Report{}, fmt.Errorf("begin report: %w", err)
	}
	defer tx.Rollback(ctx)

	// Serializes reports from one reporter on one target, so two submissions
	// at once cannot both find no open report and both insert.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
		"report:"+input.ReporterUserID+":"+input.TargetType+":"+input.TargetID); err != nil {
		return Report{}, fmt.Errorf("lock report target: %w", err)
	}

	var report Report
	var sameRequest bool
	err = tx.QueryRow(ctx, `
		SELECT id::text, target_type, target_id::text, status,
		       idempotency_key IS NOT DISTINCT FROM NULLIF($4, '')::uuid
		FROM reports
		WHERE reporter_user_id = $1::uuid
		  AND target_type = $2
		  AND target_id = $3::uuid
		  AND status IN ('open', 'in_review')
		  AND deleted_at IS NULL
		ORDER BY created_at
		LIMIT 1
	`, input.ReporterUserID, input.TargetType, input.TargetID, input.IdempotencyKey).Scan(
		&report.ID,
		&report.TargetType,
		&report.TargetID,
		&report.Status,
		&sameRequest,
	)
	switch {
	case err == nil && sameRequest:
		return report, nil
	case err == nil:
		return Report{}, ErrReportAlreadyOpen
	case !errors.Is(err, pgx.ErrNoRows):
		return Report{}, fmt.Errorf("find open report: %w", err)
	}

	err = tx.QueryRow(ctx, `
		INSERT INTO reports (reporter_user_id, target_type, target_id, reason, idempotency_key)
		VALUES ($1::uuid, $2, $3::uuid, $4, NULLIF($5, '')::uuid)
		ON CONFLICT (idempotency_key) DO NOTHING
		RETURNING id::text, target_type, target_id::text, status
	`, input.ReporterUserID, input.TargetType, input.TargetID, input.Reason, input.IdempotencyKey).Scan(
		&report.ID,
		&report.TargetType,
		&report.TargetID,
		&report.Status,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return reportForIdempotencyKey(ctx, tx, input)
	}
	if err != nil {
		return Report{}, fmt.Errorf("create report: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Report{}, fmt.Errorf("commit report: %w", err)
	}
	return report, nil
}

// reportForIdempotencyKey returns the report an earlier request created with
// the input's key. The reporter and target must match.
func reportForIdempotencyKey(ctx context.Context, tx pgx.Tx, input ReportInput) (Report, error) {
	var report Report
	var replayable bool
	err := tx.QueryRow(ctx, `
		SELECT id::text, target_type, target_id::text, status,
		       reporter_user_id = $2::uuid
		       AND target_type = $3
		       AND target_id = $4::uuid
		       AND deleted_at IS NULL
		FROM reports
		WHERE idempotency_key = $1::uuid
	`, input.IdempotencyKey, input.ReporterUserID, input.TargetType, input.TargetID).Scan(
		&report.ID,
		&report.TargetType,
		&report.TargetID,
		&report.Status,
		&replayable,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return Report{}, ErrIdempotencyKeyReused
	}
	if err != nil {
		return Report{}, fmt.Errorf("load report by idempotency key: %w", err)
	}
	if !replayable {
		return Report{}, ErrIdempotencyKeyReused
	}
	return report, nil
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
		return "", ErrReportTargetNotFound
	}
	if err != nil {
		return "", fmt.Errorf("get report event target: %w", err)
	}
	return eventID, nil
}

func (r *PostgresRepository) activeUserID(ctx context.Context, publicID string) (string, error) {
	var id string
	err := r.pool.QueryRow(ctx, `
		SELECT id::text
		FROM users
		WHERE public_id = $1
		  AND deleted_at IS NULL
		  AND account_status = 'active'
	`, strings.TrimSpace(publicID)).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrReportTargetNotFound
	}
	if err != nil {
		return "", fmt.Errorf("find report user target: %w", err)
	}
	return id, nil
}

func normalizeSupportTicket(input SupportTicketInput) SupportTicketInput {
	input.SubmitterUserID = strings.TrimSpace(input.SubmitterUserID)
	input.ContactEmail = normalizeEmailAddress(input.ContactEmail)
	input.Name = strings.TrimSpace(input.Name)
	input.Subject = strings.TrimSpace(input.Subject)
	input.Message = strings.TrimSpace(input.Message)
	input.IdempotencyKey = strings.TrimSpace(input.IdempotencyKey)
	return input
}

func normalizeEmailAddress(value string) string {
	address, err := mail.ParseAddress(strings.TrimSpace(value))
	if err != nil {
		return strings.ToLower(strings.TrimSpace(value))
	}
	return strings.ToLower(strings.TrimSpace(address.Address))
}

func normalizeReport(input ReportInput) ReportInput {
	input.ReporterUserID = strings.TrimSpace(input.ReporterUserID)
	input.TargetType = strings.TrimSpace(input.TargetType)
	input.TargetID = strings.TrimSpace(input.TargetID)
	input.Reason = strings.TrimSpace(input.Reason)
	input.IdempotencyKey = strings.TrimSpace(input.IdempotencyKey)
	return input
}
