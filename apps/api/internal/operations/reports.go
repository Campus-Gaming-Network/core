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

const reportColumns = `
	id::text, reporter_user_id::text, target_type, target_id::text,
	reason, status, assigned_to_user_id::text, resolution_note,
	retention_started_at, created_at, updated_at,
	(SELECT name FROM users WHERE users.id = reports.reporter_user_id),
	CASE target_type
		WHEN 'event' THEN (SELECT title FROM events WHERE events.id = reports.target_id)
		WHEN 'user' THEN (SELECT name FROM users WHERE users.id = reports.target_id)
		WHEN 'team' THEN (SELECT name FROM teams WHERE teams.id = reports.target_id)
		WHEN 'club' THEN (SELECT name FROM clubs WHERE clubs.id = reports.target_id)
	END,
	(SELECT name FROM users WHERE users.id = reports.assigned_to_user_id),
	CASE target_type
		WHEN 'event' THEN (SELECT slug FROM events WHERE events.id = reports.target_id)
		WHEN 'team' THEN (SELECT slug FROM teams WHERE teams.id = reports.target_id)
		WHEN 'club' THEN (SELECT slug FROM clubs WHERE clubs.id = reports.target_id)
	END
`

const reportSummaryColumns = `
	id::text, reporter_user_id::text, target_type, target_id::text,
	status, assigned_to_user_id::text, retention_started_at, created_at, updated_at,
	(SELECT name FROM users WHERE users.id = reports.reporter_user_id),
	CASE target_type
		WHEN 'event' THEN (SELECT title FROM events WHERE events.id = reports.target_id)
		WHEN 'user' THEN (SELECT name FROM users WHERE users.id = reports.target_id)
		WHEN 'team' THEN (SELECT name FROM teams WHERE teams.id = reports.target_id)
		WHEN 'club' THEN (SELECT name FROM clubs WHERE clubs.id = reports.target_id)
	END,
	(SELECT name FROM users WHERE users.id = reports.assigned_to_user_id)
`

// ListReports returns a page of reports matching filter, newest first.
func (r *PostgresRepository) ListReports(ctx context.Context, filter QueueFilter) ([]ReportSummary, error) {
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
		SELECT `+reportSummaryColumns+`
		FROM reports
		WHERE deleted_at IS NULL
		  AND ($1 = '' OR status = $1)
		  AND (
		      $2::text IS NULL
		      OR ($2 = '' AND assigned_to_user_id IS NULL)
		      OR assigned_to_user_id = NULLIF($2, '')::uuid
		  )
		  AND (
		      $3 = ''
		      OR reporter_user_id IN (
		          SELECT id FROM users
		          WHERE id::text = $3 OR lower(email::text) LIKE $4 OR lower(name) LIKE $4
		      )
		  )
		  AND (
		      $5::timestamptz IS NULL
		      OR (NOT $7 AND (created_at, id) < ($5::timestamptz, $6::uuid))
		      OR ($7 AND (created_at, id) > ($5::timestamptz, $6::uuid))
		  )
		  AND ($9 = '' OR target_type = $9)
		  AND ($10 = '' OR (target_type = 'user' AND target_id = NULLIF($10, '')::uuid))
		  AND ($11 = '' OR target_id = NULLIF($11, '')::uuid)
		`+order+`
		LIMIT $8
	`, filter.Status, assigneeArgument(filter.AssignedToUserID), filter.UserQuery, queueUserPrefix(filter.UserQuery), cursorTime, cursorID, before, pageLimit(filter.Limit), filter.TargetType, filter.TargetUserID, filter.TargetID)
	if err != nil {
		return nil, fmt.Errorf("list reports: %w", err)
	}
	defer rows.Close()

	reports := make([]ReportSummary, 0)
	for rows.Next() {
		report, scanErr := scanReportSummary(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("scan report: %w", scanErr)
		}
		reports = append(reports, report)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate reports: %w", err)
	}
	if before {
		reverseQueuePage(reports)
	}
	return reports, nil
}

// GetReport returns a report, or ErrQueueItemNotFound.
func (r *PostgresRepository) GetReport(ctx context.Context, id string) (Report, error) {
	report, err := scanReport(r.pool.QueryRow(ctx, `
		SELECT `+reportColumns+`
		FROM reports
		WHERE id = $1::uuid AND deleted_at IS NULL
	`, strings.TrimSpace(id)))
	if errors.Is(err, pgx.ErrNoRows) {
		return Report{}, ErrQueueItemNotFound
	}
	if err != nil {
		return Report{}, fmt.Errorf("get report: %w", err)
	}
	return report, nil
}

// PatchReport applies patch to a report and audits the change in the same
// transaction. It returns ErrQueueItemConflict when the report changed since
// patch.ExpectedUpdatedAt and ErrNoChanges when the patch alters nothing.
func (r *PostgresRepository) PatchReport(ctx context.Context, id string, patch QueuePatch) (Report, error) {
	id = strings.TrimSpace(id)
	patch = normalizeQueuePatch(patch)
	if id == "" {
		return Report{}, ErrQueueItemNotFound
	}
	if err := ValidateQueuePatch(patch); err != nil {
		return Report{}, err
	}

	tx, err := r.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return Report{}, fmt.Errorf("begin report patch: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	current, err := scanReport(tx.QueryRow(ctx, `
		SELECT `+reportColumns+`
		FROM reports
		WHERE id = $1::uuid AND deleted_at IS NULL
		FOR UPDATE
	`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return Report{}, ErrQueueItemNotFound
	}
	if err != nil {
		return Report{}, fmt.Errorf("get report for patch: %w", err)
	}
	if !current.UpdatedAt.Equal(patch.ExpectedUpdatedAt) {
		return Report{}, ErrQueueItemConflict
	}

	nextStatus, nextAssignee, nextNote := applyQueuePatch(current.Status, current.AssignedToUserID, current.ResolutionNote, patch)
	if queueStateEqual(current.Status, current.AssignedToUserID, current.ResolutionNote, nextStatus, nextAssignee, nextNote) {
		return Report{}, ErrNoChanges
	}
	nextRetentionStartedAt := retentionStartedAtForTransition(
		current.Status, nextStatus, current.RetentionStartedAt, time.Now().UTC(),
	)

	updated, err := scanReport(tx.QueryRow(ctx, `
		UPDATE reports
		SET status = $2,
		    assigned_to_user_id = NULLIF($3, '')::uuid,
		    resolution_note = $4,
		    retention_started_at = $5
		WHERE id = $1::uuid
		RETURNING `+reportColumns+`
	`, id, nextStatus, nullableValue(nextAssignee), nextNote, nextRetentionStartedAt))
	if err != nil {
		return Report{}, fmt.Errorf("patch report: %w", err)
	}
	if err := insertQueueAudit(
		ctx, tx, patch, adminaudit.ActionReportUpdated, adminaudit.EntityReport, id,
		current.Status, current.AssignedToUserID, current.RetentionStartedAt,
		updated.Status, updated.AssignedToUserID, updated.RetentionStartedAt,
		current.ResolutionNote != updated.ResolutionNote,
	); err != nil {
		return Report{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Report{}, fmt.Errorf("commit report patch: %w", err)
	}
	return updated, nil
}

func scanReport(row pgx.Row) (Report, error) {
	var report Report
	err := row.Scan(
		&report.ID,
		&report.ReporterUserID,
		&report.TargetType,
		&report.TargetID,
		&report.Reason,
		&report.Status,
		&report.AssignedToUserID,
		&report.ResolutionNote,
		&report.RetentionStartedAt,
		&report.CreatedAt,
		&report.UpdatedAt,
		&report.ReporterName,
		&report.TargetName,
		&report.AssignedToName,
		&report.TargetSlug,
	)
	return report, err
}

func scanReportSummary(row pgx.Row) (ReportSummary, error) {
	var report ReportSummary
	err := row.Scan(
		&report.ID,
		&report.ReporterUserID,
		&report.TargetType,
		&report.TargetID,
		&report.Status,
		&report.AssignedToUserID,
		&report.RetentionStartedAt,
		&report.CreatedAt,
		&report.UpdatedAt,
		&report.ReporterName,
		&report.TargetName,
		&report.AssignedToName,
	)
	return report, err
}
