// Package operations provides the database primitives used by the Admin
// Console and by authenticated in-app notification endpoints. Callers must
// enforce site-admin authorization before exposing moderation data or applying
// a queue patch.
package operations

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminaudit"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/pagecursor"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Errors returned by queue and notification operations.
var (
	ErrQueueItemNotFound       = apperror.New(apperror.KindNotFound, "queue_item_not_found", "queue item not found")
	ErrQueueItemConflict       = apperror.New(apperror.KindConflict, "queue_item_conflict", "queue item changed since it was read")
	ErrNotificationNotFound    = errors.New("notification not found")
	ErrNotificationUserMissing = errors.New("notification user not found")
	ErrNoChanges               = apperror.New(apperror.KindConflict, "queue_no_changes", "no queue changes requested")
)

// QueueStatus is the workflow state of a report or support ticket.
type QueueStatus string

const (
	// Queue statuses.
	QueueStatusOpen     QueueStatus = "open"
	QueueStatusInReview QueueStatus = "in_review"
	QueueStatusResolved QueueStatus = "resolved"
	QueueStatusClosed   QueueStatus = "closed"

	defaultPageLimit = 50
	maximumPageLimit = 200
)

// QueueCounts summarizes the work still waiting in one queue. Unassigned
// counts open items nobody has picked up.
type QueueCounts struct {
	Open       int `json:"open"`
	InReview   int `json:"in_review"`
	Unassigned int `json:"unassigned"`
}

// QueueFilter selects a page of reports or support tickets. Empty fields do
// not filter. A non-nil empty AssignedToUserID selects unassigned items, and
// UserQuery matches the reporter or submitter by ID, email, or name.
type QueueFilter struct {
	Status QueueStatus
	// TargetType narrows reports to one reported entity type. Support tickets
	// have no target and reject it.
	TargetType string
	// TargetUserID narrows reports to those filed against one user. Support
	// tickets have no target and reject it.
	TargetUserID string
	// TargetID narrows reports to those filed against one record of
	// TargetType, which it requires.
	TargetID         string
	AssignedToUserID *string
	UserQuery        string
	Limit            int
	After            *pagecursor.Cursor
	Before           *pagecursor.Cursor
}

// QueuePatch is a partial update. A non-nil AssignedToUserID containing an
// empty string clears the assignee; the same convention applies to the note.
type QueuePatch struct {
	ActorUserID       string
	AdminSessionID    string
	RequestID         string
	ExpectedUpdatedAt time.Time
	Status            *QueueStatus
	AssignedToUserID  *string
	ResolutionNote    *string
}

// Report is a user's report of an event, another user, a team, or a club,
// with the names the Admin Console shows.
type Report struct {
	ID                 string      `json:"id"`
	ReporterUserID     string      `json:"reporter_user_id"`
	TargetType         string      `json:"target_type"`
	TargetID           string      `json:"target_id"`
	Reason             string      `json:"reason"`
	Status             QueueStatus `json:"status"`
	AssignedToUserID   *string     `json:"assigned_to_user_id,omitempty"`
	ResolutionNote     string      `json:"resolution_note"`
	RetentionStartedAt *time.Time  `json:"retention_started_at"`
	CreatedAt          time.Time   `json:"created_at"`
	UpdatedAt          time.Time   `json:"updated_at"`
	ReporterName       *string     `json:"reporter_name,omitempty"`
	TargetName         *string     `json:"target_name,omitempty"`
	AssignedToName     *string     `json:"assigned_to_name,omitempty"`
	// TargetSlug locates a reported event, team, or club on the public site.
	TargetSlug *string `json:"target_slug,omitempty"`
}

// ReportSummary is a Report without the reason and resolution note, for lists.
type ReportSummary struct {
	ID                 string      `json:"id"`
	ReporterUserID     string      `json:"reporter_user_id"`
	TargetType         string      `json:"target_type"`
	TargetID           string      `json:"target_id"`
	Status             QueueStatus `json:"status"`
	AssignedToUserID   *string     `json:"assigned_to_user_id,omitempty"`
	RetentionStartedAt *time.Time  `json:"retention_started_at"`
	CreatedAt          time.Time   `json:"created_at"`
	UpdatedAt          time.Time   `json:"updated_at"`
	ReporterName       *string     `json:"reporter_name,omitempty"`
	TargetName         *string     `json:"target_name,omitempty"`
	AssignedToName     *string     `json:"assigned_to_name,omitempty"`
}

// SupportTicket is a message sent through the support form. Submitter fields
// are empty when the sender was not signed in or has deleted their account.
type SupportTicket struct {
	ID                 string      `json:"id"`
	SubmitterUserID    *string     `json:"submitter_user_id,omitempty"`
	SubmitterDeletedAt *time.Time  `json:"submitter_deleted_at,omitempty"`
	ContactEmail       string      `json:"contact_email"`
	Name               string      `json:"name"`
	Subject            string      `json:"subject"`
	Message            string      `json:"message"`
	Status             QueueStatus `json:"status"`
	AssignedToUserID   *string     `json:"assigned_to_user_id,omitempty"`
	ResolutionNote     string      `json:"resolution_note"`
	RetentionStartedAt *time.Time  `json:"retention_started_at"`
	CreatedAt          time.Time   `json:"created_at"`
	UpdatedAt          time.Time   `json:"updated_at"`
	SubmitterName      *string     `json:"submitter_name,omitempty"`
	AssignedToName     *string     `json:"assigned_to_name,omitempty"`
}

// SupportTicketSummary is a SupportTicket without the message, contact
// details, and resolution note, for lists.
type SupportTicketSummary struct {
	ID                 string      `json:"id"`
	SubmitterUserID    *string     `json:"submitter_user_id,omitempty"`
	SubmitterDeletedAt *time.Time  `json:"submitter_deleted_at,omitempty"`
	Subject            string      `json:"subject"`
	Status             QueueStatus `json:"status"`
	AssignedToUserID   *string     `json:"assigned_to_user_id,omitempty"`
	RetentionStartedAt *time.Time  `json:"retention_started_at"`
	CreatedAt          time.Time   `json:"created_at"`
	UpdatedAt          time.Time   `json:"updated_at"`
	SubmitterName      *string     `json:"submitter_name,omitempty"`
	AssignedToName     *string     `json:"assigned_to_name,omitempty"`
}

// AuditEntry is one row of a record's audit history.
type AuditEntry = adminaudit.Entry

// Notification is an in-app notification for one user.
type Notification struct {
	ID         string          `json:"id"`
	UserID     string          `json:"user_id"`
	Type       string          `json:"type"`
	Title      string          `json:"title"`
	Body       string          `json:"body"`
	EntityType *string         `json:"entity_type,omitempty"`
	EntityID   *string         `json:"entity_id,omitempty"`
	Payload    json.RawMessage `json:"payload"`
	ReadAt     *time.Time      `json:"read_at,omitempty"`
	CreatedAt  time.Time       `json:"created_at"`
}

// NotificationInput describes a notification to create. EntityType and
// EntityID, when set, name the record it links to and must be given together.
type NotificationInput struct {
	UserID     string
	Type       string
	Title      string
	Body       string
	EntityType string
	EntityID   string
	Payload    json.RawMessage
}

// NotificationFilter selects a user's notifications, newest first.
type NotificationFilter struct {
	UnreadOnly bool
	Limit      int
}

// AuditFilter selects a page of a record's audit history.
type AuditFilter struct {
	Limit  int
	After  *pagecursor.Cursor
	Before *pagecursor.Cursor
}

// Repository is the persistence boundary for moderation queues, audit
// history, and in-app notifications.
type Repository interface {
	ListReports(ctx context.Context, filter QueueFilter) ([]ReportSummary, error)
	CountReports(ctx context.Context) (QueueCounts, error)
	CountSupportTickets(ctx context.Context) (QueueCounts, error)
	GetReport(ctx context.Context, id string) (Report, error)
	PatchReport(ctx context.Context, id string, patch QueuePatch) (Report, error)
	ListSupportTickets(ctx context.Context, filter QueueFilter) ([]SupportTicketSummary, error)
	GetSupportTicket(ctx context.Context, id string) (SupportTicket, error)
	PatchSupportTicket(ctx context.Context, id string, patch QueuePatch) (SupportTicket, error)
	ListAuditHistory(ctx context.Context, entityType string, entityID string, filter AuditFilter) ([]AuditEntry, error)
	CreateNotification(ctx context.Context, input NotificationInput) (Notification, error)
	ListNotifications(ctx context.Context, userID string, filter NotificationFilter) ([]Notification, error)
	MarkNotificationRead(ctx context.Context, userID string, notificationID string) (Notification, error)
}

// PostgresRepository implements Repository on Postgres.
type PostgresRepository struct {
	pool *pgxpool.Pool
}

// NewPostgresRepository returns a repository that uses pool.
func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{pool: pool}
}

// ValidateQueueFilter checks the status, assignee, target, user query, limit,
// and cursors of a queue filter.
func ValidateQueueFilter(filter QueueFilter) error {
	if filter.Status != "" && !validQueueStatus(filter.Status) {
		return apperror.Validation("queue status must be open, in_review, resolved, or closed")
	}
	if filter.AssignedToUserID != nil && *filter.AssignedToUserID != "" && !validUUID(*filter.AssignedToUserID) {
		return apperror.Validation("queue assignee must be a valid UUID or unassigned")
	}
	switch filter.TargetType {
	case "", "event", "user", "team", "club":
	default:
		return apperror.Validation("report target type must be event, user, team, or club")
	}
	if filter.TargetUserID != "" && !validUUID(filter.TargetUserID) {
		return apperror.Validation("report target user must be a valid UUID")
	}
	if filter.TargetID != "" && (filter.TargetType == "" || !validUUID(filter.TargetID)) {
		return apperror.Validation("report target must be a valid UUID with a target type")
	}
	if filter.UserQuery != "" && (!utf8.ValidString(filter.UserQuery) || strings.ContainsRune(filter.UserQuery, 0) ||
		utf8.RuneCountInString(filter.UserQuery) < 2 || utf8.RuneCountInString(filter.UserQuery) > 100) {
		return apperror.Validation("queue user search must be between 2 and 100 characters")
	}
	if filter.Limit < 0 || filter.Limit > maximumPageLimit+1 {
		return apperror.Validation("queue limit is out of range")
	}
	if filter.After != nil && filter.Before != nil {
		return apperror.Wrap(apperror.KindValidation, "invalid_cursor", pagecursor.ErrInvalid)
	}
	return nil
}

// ValidateQueuePatch checks the audit correlation, expected version, and
// changed fields of a patch. It returns ErrNoChanges when the patch changes
// nothing.
func ValidateQueuePatch(patch QueuePatch) error {
	if strings.TrimSpace(patch.ActorUserID) == "" {
		return apperror.Validation("actor user is required")
	}
	if strings.TrimSpace(patch.AdminSessionID) == "" || strings.TrimSpace(patch.RequestID) == "" {
		return apperror.Validation("admin session and request id are required")
	}
	if err := (adminaudit.Correlation{
		ActorUserID:    patch.ActorUserID,
		AdminSessionID: patch.AdminSessionID,
		RequestID:      patch.RequestID,
	}).Validate(); err != nil {
		return apperror.Validation("audit correlation is invalid")
	}
	if patch.ExpectedUpdatedAt.IsZero() {
		return apperror.Validation("expected updated_at is required")
	}
	if patch.Status == nil && patch.AssignedToUserID == nil && patch.ResolutionNote == nil {
		return ErrNoChanges
	}
	if patch.Status != nil && !validQueueStatus(*patch.Status) {
		return apperror.Validation("queue status must be open, in_review, resolved, or closed")
	}
	if patch.AssignedToUserID != nil && *patch.AssignedToUserID != "" && !validUUID(*patch.AssignedToUserID) {
		return apperror.Validation("queue assignee must be a valid UUID or empty")
	}
	if patch.ResolutionNote != nil && len(strings.TrimSpace(*patch.ResolutionNote)) > 5000 {
		return apperror.Validation("resolution note must be 5,000 characters or fewer")
	}
	return nil
}

// CountReports returns how many reports are open, in review, and unassigned.
func (r *PostgresRepository) CountReports(ctx context.Context) (QueueCounts, error) {
	return r.countQueue(ctx, "reports")
}

// CountSupportTickets returns how many support tickets are open, in review,
// and unassigned.
func (r *PostgresRepository) CountSupportTickets(ctx context.Context) (QueueCounts, error) {
	return r.countQueue(ctx, "support_tickets")
}

// countQueue takes only the two fixed table names above.
func (r *PostgresRepository) countQueue(ctx context.Context, table string) (QueueCounts, error) {
	var counts QueueCounts
	err := r.pool.QueryRow(ctx, `
		SELECT count(*) FILTER (WHERE status = 'open'),
		       count(*) FILTER (WHERE status = 'in_review'),
		       count(*) FILTER (WHERE status = 'open' AND assigned_to_user_id IS NULL)
		FROM `+table+`
		WHERE deleted_at IS NULL AND status IN ('open', 'in_review')
	`).Scan(&counts.Open, &counts.InReview, &counts.Unassigned)
	if err != nil {
		return QueueCounts{}, fmt.Errorf("count %s: %w", table, err)
	}
	return counts, nil
}

// ListAuditHistory returns a page of the audit history of one record.
func (r *PostgresRepository) ListAuditHistory(ctx context.Context, entityType string, entityID string, filter AuditFilter) ([]AuditEntry, error) {
	entityType = strings.TrimSpace(entityType)
	entityID = strings.TrimSpace(entityID)
	if entityType == "" || len(entityType) > 80 {
		return nil, errors.New("audit entity type is required and must be 80 characters or fewer")
	}
	if entityID == "" {
		return nil, errors.New("audit entity id is required")
	}
	if filter.Limit < 0 || filter.Limit > maximumPageLimit+1 {
		return nil, apperror.Validation("audit limit is out of range")
	}
	if filter.After != nil && filter.Before != nil {
		return nil, apperror.Wrap(apperror.KindValidation, "invalid_cursor", pagecursor.ErrInvalid)
	}

	return adminaudit.NewPostgresStore(r.pool).List(ctx, adminaudit.ListParams{
		EntityType: adminaudit.EntityType(entityType),
		EntityID:   entityID,
		Limit:      pageLimit(filter.Limit),
		After:      filter.After,
		Before:     filter.Before,
	})
}

func validQueueStatus(status QueueStatus) bool {
	switch status {
	case QueueStatusOpen, QueueStatusInReview, QueueStatusResolved, QueueStatusClosed:
		return true
	default:
		return false
	}
}

func normalizeQueuePatch(patch QueuePatch) QueuePatch {
	patch.ActorUserID = strings.TrimSpace(patch.ActorUserID)
	patch.AdminSessionID = strings.TrimSpace(patch.AdminSessionID)
	patch.RequestID = strings.TrimSpace(patch.RequestID)
	patch.ExpectedUpdatedAt = patch.ExpectedUpdatedAt.UTC()
	if patch.Status != nil {
		status := QueueStatus(strings.TrimSpace(string(*patch.Status)))
		patch.Status = &status
	}
	if patch.AssignedToUserID != nil {
		assignee := strings.TrimSpace(*patch.AssignedToUserID)
		patch.AssignedToUserID = &assignee
	}
	if patch.ResolutionNote != nil {
		note := strings.TrimSpace(*patch.ResolutionNote)
		patch.ResolutionNote = &note
	}
	return patch
}

func normalizeQueueFilter(filter QueueFilter) QueueFilter {
	filter.Status = QueueStatus(strings.TrimSpace(string(filter.Status)))
	filter.UserQuery = strings.TrimSpace(filter.UserQuery)
	filter.TargetType = strings.TrimSpace(filter.TargetType)
	filter.TargetUserID = strings.TrimSpace(filter.TargetUserID)
	filter.TargetID = strings.TrimSpace(filter.TargetID)
	if filter.AssignedToUserID != nil {
		value := strings.TrimSpace(*filter.AssignedToUserID)
		filter.AssignedToUserID = &value
	}
	return filter
}

func queueUserPrefix(query string) string {
	value := strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`).Replace(strings.ToLower(strings.TrimSpace(query)))
	return value + "%"
}

func pageLimit(limit int) int {
	if limit == 0 {
		return defaultPageLimit
	}
	if limit > maximumPageLimit {
		return maximumPageLimit
	}
	return limit
}

func queueCursorValues(after *pagecursor.Cursor, before *pagecursor.Cursor) (any, any, bool) {
	if before != nil {
		return before.Timestamp, before.ID, true
	}
	if after != nil {
		return after.Timestamp, after.ID, false
	}
	return nil, nil, false
}

func assigneeArgument(assignedToUserID *string) any {
	if assignedToUserID == nil {
		return nil
	}
	return *assignedToUserID
}

func reverseQueuePage[T any](items []T) {
	for left, right := 0, len(items)-1; left < right; left, right = left+1, right-1 {
		items[left], items[right] = items[right], items[left]
	}
}

func validUUID(value string) bool {
	var parsed pgtype.UUID
	return parsed.Scan(strings.TrimSpace(value)) == nil && parsed.Valid
}

func applyQueuePatch(status QueueStatus, assignee *string, note string, patch QueuePatch) (QueueStatus, *string, string) {
	nextStatus := status
	if patch.Status != nil {
		nextStatus = *patch.Status
	}
	nextAssignee := assignee
	if patch.AssignedToUserID != nil {
		nextAssignee = optionalString(*patch.AssignedToUserID)
	}
	nextNote := note
	if patch.ResolutionNote != nil {
		nextNote = *patch.ResolutionNote
	}
	return nextStatus, nextAssignee, nextNote
}

func queueStateEqual(currentStatus QueueStatus, currentAssignee *string, currentNote string, nextStatus QueueStatus, nextAssignee *string, nextNote string) bool {
	return currentStatus == nextStatus && optionalStringEqual(currentAssignee, nextAssignee) && currentNote == nextNote
}

func retentionStartedAtForTransition(
	currentStatus QueueStatus,
	nextStatus QueueStatus,
	current *time.Time,
	now time.Time,
) *time.Time {
	if !terminalQueueStatus(nextStatus) {
		return nil
	}
	if terminalQueueStatus(currentStatus) {
		return current
	}
	startedAt := now
	return &startedAt
}

func terminalQueueStatus(status QueueStatus) bool {
	return status == QueueStatusResolved || status == QueueStatusClosed
}

func optionalString(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

func nullableValue(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func optionalStringEqual(left *string, right *string) bool {
	if left == nil || right == nil {
		return left == nil && right == nil
	}
	return *left == *right
}

func insertQueueAudit(
	ctx context.Context,
	tx pgx.Tx,
	patch QueuePatch,
	action adminaudit.Action,
	entityType adminaudit.EntityType,
	entityID string,
	beforeStatus QueueStatus,
	beforeAssignee *string,
	beforeRetentionStartedAt *time.Time,
	afterStatus QueueStatus,
	afterAssignee *string,
	afterRetentionStartedAt *time.Time,
	resolutionNoteChanged bool,
) error {
	if _, err := adminaudit.NewPostgresStoreForTransaction(tx).Insert(ctx, adminaudit.WriteInput{
		Correlation: adminaudit.Correlation{
			ActorUserID:    patch.ActorUserID,
			AdminSessionID: patch.AdminSessionID,
			RequestID:      patch.RequestID,
		},
		Action:     action,
		EntityType: entityType,
		EntityID:   entityID,
		Before: adminaudit.QueueState{
			Status:             string(beforeStatus),
			AssignedToUserID:   beforeAssignee,
			RetentionStartedAt: beforeRetentionStartedAt,
		},
		After: adminaudit.QueueState{
			Status:             string(afterStatus),
			AssignedToUserID:   afterAssignee,
			RetentionStartedAt: afterRetentionStartedAt,
		},
		Metadata: adminaudit.Metadata{ResolutionNoteChanged: resolutionNoteChanged},
	}); err != nil {
		return fmt.Errorf("write queue audit: %w", err)
	}
	return nil
}
