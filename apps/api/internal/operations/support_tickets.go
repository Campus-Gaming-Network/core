package operations

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminaudit"
	"github.com/jackc/pgx/v5"
)

const supportTicketColumns = `
	id::text, submitter_user_id::text, submitter_deleted_at,
	contact_email, name, subject, message, status,
	assigned_to_user_id::text, resolution_note,
	retention_started_at, created_at, updated_at,
	(SELECT name FROM users WHERE users.id = support_tickets.submitter_user_id),
	(SELECT name FROM users WHERE users.id = support_tickets.assigned_to_user_id)
`

const supportTicketSummaryColumns = `
	id::text, submitter_user_id::text, submitter_deleted_at, subject, status,
	assigned_to_user_id::text, retention_started_at, created_at, updated_at,
	(SELECT name FROM users WHERE users.id = support_tickets.submitter_user_id),
	(SELECT name FROM users WHERE users.id = support_tickets.assigned_to_user_id)
`

// ListSupportTickets returns a page of support tickets matching filter,
// newest first.
func (r *PostgresRepository) ListSupportTickets(ctx context.Context, filter QueueFilter) ([]SupportTicketSummary, error) {
	filter = normalizeQueueFilter(filter)
	if err := ValidateQueueFilter(filter); err != nil {
		return nil, err
	}
	cursorTime, cursorID, before := queueCursorValues(filter.After, filter.Before)
	order := "ORDER BY created_at DESC, id DESC"
	if before {
		order = "ORDER BY created_at, id"
	}

	rows, err := r.pool.Query(ctx, `
		SELECT `+supportTicketSummaryColumns+`
		FROM support_tickets
		WHERE deleted_at IS NULL
		  AND ($1 = '' OR status = $1)
		  AND (
		      $2::text IS NULL
		      OR ($2 = '' AND assigned_to_user_id IS NULL)
		      OR assigned_to_user_id = NULLIF($2, '')::uuid
		  )
		  AND (
		      $3 = ''
		      OR submitter_user_id IN (
		          SELECT id FROM users
		          WHERE id::text = $3 OR lower(email::text) LIKE $4 OR lower(name) LIKE $4
		      )
		  )
		  AND (
		      $5::timestamptz IS NULL
		      OR (NOT $7 AND (created_at, id) < ($5::timestamptz, $6::uuid))
		      OR ($7 AND (created_at, id) > ($5::timestamptz, $6::uuid))
		  )
		`+order+`
		LIMIT $8
	`, filter.Status, assigneeArgument(filter.AssignedToUserID), filter.UserQuery, queueUserPrefix(filter.UserQuery), cursorTime, cursorID, before, pageLimit(filter.Limit))
	if err != nil {
		return nil, fmt.Errorf("list support tickets: %w", err)
	}
	defer rows.Close()

	tickets := make([]SupportTicketSummary, 0)
	for rows.Next() {
		ticket, scanErr := scanSupportTicketSummary(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("scan support ticket: %w", scanErr)
		}
		tickets = append(tickets, ticket)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate support tickets: %w", err)
	}
	if before {
		reverseQueuePage(tickets)
	}
	return tickets, nil
}

// GetSupportTicket returns a support ticket, or ErrQueueItemNotFound.
func (r *PostgresRepository) GetSupportTicket(ctx context.Context, id string) (SupportTicket, error) {
	ticket, err := scanSupportTicket(r.pool.QueryRow(ctx, `
		SELECT `+supportTicketColumns+`
		FROM support_tickets
		WHERE id = $1::uuid AND deleted_at IS NULL
	`, strings.TrimSpace(id)))
	if errors.Is(err, pgx.ErrNoRows) {
		return SupportTicket{}, ErrQueueItemNotFound
	}
	if err != nil {
		return SupportTicket{}, fmt.Errorf("get support ticket: %w", err)
	}
	return ticket, nil
}

// PatchSupportTicket applies patch to a support ticket and audits the change
// in the same transaction. It returns ErrQueueItemConflict when the ticket
// changed since patch.ExpectedUpdatedAt and ErrNoChanges when the patch alters
// nothing.
func (r *PostgresRepository) PatchSupportTicket(ctx context.Context, id string, patch QueuePatch) (SupportTicket, error) {
	id = strings.TrimSpace(id)
	patch = normalizeQueuePatch(patch)
	if id == "" {
		return SupportTicket{}, ErrQueueItemNotFound
	}
	if err := ValidateQueuePatch(patch); err != nil {
		return SupportTicket{}, err
	}

	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return SupportTicket{}, fmt.Errorf("begin support ticket patch: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	current, err := scanSupportTicket(tx.QueryRow(ctx, `
		SELECT `+supportTicketColumns+`
		FROM support_tickets
		WHERE id = $1::uuid AND deleted_at IS NULL
		FOR UPDATE
	`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return SupportTicket{}, ErrQueueItemNotFound
	}
	if err != nil {
		return SupportTicket{}, fmt.Errorf("get support ticket for patch: %w", err)
	}
	if !current.UpdatedAt.Equal(patch.ExpectedUpdatedAt) {
		return SupportTicket{}, ErrQueueItemConflict
	}

	nextStatus, nextAssignee, nextNote := applyQueuePatch(current.Status, current.AssignedToUserID, current.ResolutionNote, patch)
	if queueStateEqual(current.Status, current.AssignedToUserID, current.ResolutionNote, nextStatus, nextAssignee, nextNote) {
		return SupportTicket{}, ErrNoChanges
	}
	nextRetentionStartedAt := retentionStartedAtForTransition(
		current.Status, nextStatus, current.RetentionStartedAt, time.Now().UTC(),
	)

	updated, err := scanSupportTicket(tx.QueryRow(ctx, `
		UPDATE support_tickets
		SET status = $2,
		    assigned_to_user_id = NULLIF($3, '')::uuid,
		    resolution_note = $4,
		    contact_email = CASE
		        WHEN $2 IN ('resolved', 'closed') AND submitter_deleted_at IS NOT NULL
		            THEN 'deleted@deleted.invalid'
		        ELSE contact_email
		    END,
		    name = CASE
		        WHEN $2 IN ('resolved', 'closed') AND submitter_deleted_at IS NOT NULL
		            THEN ''
		        ELSE name
		    END,
		    retention_started_at = $5
		WHERE id = $1::uuid
		RETURNING `+supportTicketColumns+`
	`, id, nextStatus, nullableValue(nextAssignee), nextNote, nextRetentionStartedAt))
	if err != nil {
		return SupportTicket{}, fmt.Errorf("patch support ticket: %w", err)
	}
	if err := insertQueueAudit(
		ctx, tx, patch, adminaudit.ActionSupportTicketUpdated, adminaudit.EntitySupportTicket, id,
		current.Status, current.AssignedToUserID, current.RetentionStartedAt,
		updated.Status, updated.AssignedToUserID, updated.RetentionStartedAt,
		current.ResolutionNote != updated.ResolutionNote,
	); err != nil {
		return SupportTicket{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return SupportTicket{}, fmt.Errorf("commit support ticket patch: %w", err)
	}
	return updated, nil
}

func scanSupportTicket(row pgx.Row) (SupportTicket, error) {
	var ticket SupportTicket
	err := row.Scan(
		&ticket.ID,
		&ticket.SubmitterUserID,
		&ticket.SubmitterDeletedAt,
		&ticket.ContactEmail,
		&ticket.Name,
		&ticket.Subject,
		&ticket.Message,
		&ticket.Status,
		&ticket.AssignedToUserID,
		&ticket.ResolutionNote,
		&ticket.RetentionStartedAt,
		&ticket.CreatedAt,
		&ticket.UpdatedAt,
		&ticket.SubmitterName,
		&ticket.AssignedToName,
	)
	return ticket, err
}

func scanSupportTicketSummary(row pgx.Row) (SupportTicketSummary, error) {
	var ticket SupportTicketSummary
	err := row.Scan(
		&ticket.ID,
		&ticket.SubmitterUserID,
		&ticket.SubmitterDeletedAt,
		&ticket.Subject,
		&ticket.Status,
		&ticket.AssignedToUserID,
		&ticket.RetentionStartedAt,
		&ticket.CreatedAt,
		&ticket.UpdatedAt,
		&ticket.SubmitterName,
		&ticket.AssignedToName,
	)
	return ticket, err
}
