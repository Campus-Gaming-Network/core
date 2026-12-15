package operations

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
)

const notificationColumns = `
	id::text, user_id::text, type, title, body, entity_type,
	entity_id::text, payload, read_at, created_at
`

// ValidateNotification checks the lengths and pairing of a notification's
// fields and that its payload is valid JSON.
func ValidateNotification(input NotificationInput) error {
	if strings.TrimSpace(input.UserID) == "" {
		return errors.New("notification user is required")
	}
	if value := strings.TrimSpace(input.Type); value == "" || len(value) > 80 {
		return errors.New("notification type is required and must be 80 characters or fewer")
	}
	if value := strings.TrimSpace(input.Title); value == "" || len(value) > 160 {
		return errors.New("notification title is required and must be 160 characters or fewer")
	}
	if value := strings.TrimSpace(input.Body); value == "" || len(value) > 2000 {
		return errors.New("notification body is required and must be 2,000 characters or fewer")
	}
	if (strings.TrimSpace(input.EntityType) == "") != (strings.TrimSpace(input.EntityID) == "") {
		return errors.New("notification entity type and id must be provided together")
	}
	if len(strings.TrimSpace(input.EntityType)) > 80 {
		return errors.New("notification entity type must be 80 characters or fewer")
	}
	if len(bytes.TrimSpace(input.Payload)) > 0 && !json.Valid(input.Payload) {
		return errors.New("notification payload must be valid JSON")
	}
	return nil
}

// CreateNotification stores a notification for an active user, or returns
// ErrNotificationUserMissing.
func (r *PostgresRepository) CreateNotification(ctx context.Context, input NotificationInput) (Notification, error) {
	input = normalizeNotification(input)
	if err := ValidateNotification(input); err != nil {
		return Notification{}, err
	}

	payload := input.Payload
	if len(bytes.TrimSpace(payload)) == 0 {
		payload = json.RawMessage(`{}`)
	}

	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return Notification{}, fmt.Errorf("begin notification create: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var active bool
	if err := tx.QueryRow(ctx, `
		SELECT TRUE
		FROM users
		WHERE id = $1::uuid
		  AND account_status = 'active'
		  AND deleted_at IS NULL
		FOR UPDATE
	`, input.UserID).Scan(&active); errors.Is(err, pgx.ErrNoRows) {
		return Notification{}, ErrNotificationUserMissing
	} else if err != nil {
		return Notification{}, fmt.Errorf("lock notification user: %w", err)
	}

	notification, err := scanNotification(tx.QueryRow(ctx, `
		INSERT INTO notifications (
			user_id, type, title, body, entity_type, entity_id, payload
		)
		VALUES ($1::uuid, $2, $3, $4, NULLIF($5, ''), NULLIF($6, '')::uuid, $7::jsonb)
		RETURNING `+notificationColumns+`
	`, input.UserID, input.Type, input.Title, input.Body, input.EntityType, input.EntityID, payload))
	if err != nil {
		return Notification{}, fmt.Errorf("create notification: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Notification{}, fmt.Errorf("commit notification create: %w", err)
	}
	return notification, nil
}

// ListNotifications returns the user's notifications, newest first.
func (r *PostgresRepository) ListNotifications(ctx context.Context, userID string, filter NotificationFilter) ([]Notification, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil, errors.New("notification user is required")
	}
	if filter.Limit < 0 {
		return nil, errors.New("notification limit cannot be negative")
	}

	rows, err := r.pool.Query(ctx, `
		SELECT `+notificationColumns+`
		FROM notifications
		WHERE user_id = $1::uuid
		  AND (NOT $2 OR read_at IS NULL)
		ORDER BY created_at DESC, id DESC
		LIMIT $3
	`, userID, filter.UnreadOnly, pageLimit(filter.Limit))
	if err != nil {
		return nil, fmt.Errorf("list notifications: %w", err)
	}
	defer rows.Close()

	notifications := make([]Notification, 0)
	for rows.Next() {
		notification, scanErr := scanNotification(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("scan notification: %w", scanErr)
		}
		notifications = append(notifications, notification)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate notifications: %w", err)
	}
	return notifications, nil
}

// MarkNotificationRead marks one of the user's notifications read, keeping
// the original time if it already was. It returns ErrNotificationNotFound
// when the user has no such notification.
func (r *PostgresRepository) MarkNotificationRead(ctx context.Context, userID string, notificationID string) (Notification, error) {
	userID = strings.TrimSpace(userID)
	notificationID = strings.TrimSpace(notificationID)
	if userID == "" || notificationID == "" {
		return Notification{}, ErrNotificationNotFound
	}

	notification, err := scanNotification(r.pool.QueryRow(ctx, `
		UPDATE notifications
		SET read_at = COALESCE(read_at, NOW())
		WHERE id = $1::uuid AND user_id = $2::uuid
		RETURNING `+notificationColumns+`
	`, notificationID, userID))
	if errors.Is(err, pgx.ErrNoRows) {
		return Notification{}, ErrNotificationNotFound
	}
	if err != nil {
		return Notification{}, fmt.Errorf("mark notification read: %w", err)
	}
	return notification, nil
}

func normalizeNotification(input NotificationInput) NotificationInput {
	input.UserID = strings.TrimSpace(input.UserID)
	input.Type = strings.TrimSpace(input.Type)
	input.Title = strings.TrimSpace(input.Title)
	input.Body = strings.TrimSpace(input.Body)
	input.EntityType = strings.TrimSpace(input.EntityType)
	input.EntityID = strings.TrimSpace(input.EntityID)
	input.Payload = bytes.TrimSpace(input.Payload)
	return input
}

func scanNotification(row pgx.Row) (Notification, error) {
	var notification Notification
	var payload []byte
	err := row.Scan(
		&notification.ID,
		&notification.UserID,
		&notification.Type,
		&notification.Title,
		&notification.Body,
		&notification.EntityType,
		&notification.EntityID,
		&payload,
		&notification.ReadAt,
		&notification.CreatedAt,
	)
	notification.Payload = json.RawMessage(payload)
	return notification, err
}
