package adminaudit

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// PostgresStore reads and appends audit rows in Postgres.
type PostgresStore struct {
	executor postgresExecutor
}

// NewPostgresStore returns a store that runs each statement on pool.
func NewPostgresStore(pool *pgxpool.Pool) *PostgresStore {
	return &PostgresStore{executor: pool}
}

// NewPostgresStoreForTransaction binds the audit insert to the caller's
// transaction so the domain mutation and its audit either both commit or both
// roll back.
func NewPostgresStoreForTransaction(tx pgx.Tx) *PostgresStore {
	return &PostgresStore{executor: tx}
}

type postgresExecutor interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

// Insert records one audit row. Every failure wraps ErrWriteFailed.
func (store *PostgresStore) Insert(ctx context.Context, input WriteInput) (Entry, error) {
	entry, err := store.insert(ctx, input)
	if err != nil {
		return Entry{}, errors.Join(ErrWriteFailed, err)
	}
	return entry, nil
}

func (store *PostgresStore) insert(ctx context.Context, input WriteInput) (Entry, error) {
	if store == nil || store.executor == nil || input.validate() != nil {
		return Entry{}, ErrInvalidAudit
	}
	before, err := json.Marshal(input.Before)
	if err != nil {
		return Entry{}, ErrInvalidAudit
	}
	after, err := json.Marshal(input.After)
	if err != nil {
		return Entry{}, ErrInvalidAudit
	}
	metadata, err := json.Marshal(input.Metadata)
	if err != nil {
		return Entry{}, ErrInvalidAudit
	}
	if err := ValidateSafeDocuments(before, after, metadata); err != nil {
		return Entry{}, err
	}

	var entry Entry
	var storedBefore, storedAfter, storedMetadata []byte
	err = store.executor.QueryRow(ctx, `
		INSERT INTO audit_logs (
			actor_user_id, admin_session_id, request_id, action, entity_type,
			entity_id, before_json, after_json, metadata
		)
		VALUES (
			NULLIF($1, '')::uuid, NULLIF($2, '')::uuid, NULLIF($3, ''), $4, $5,
			$6::uuid, $7::jsonb, $8::jsonb, $9::jsonb
		)
		RETURNING id::text, actor_user_id::text, admin_session_id::text,
		          request_id, action, entity_type, entity_id::text,
		          before_json, after_json, metadata, created_at
	`, strings.TrimSpace(input.Correlation.ActorUserID), strings.TrimSpace(input.Correlation.AdminSessionID),
		strings.TrimSpace(input.Correlation.RequestID), input.Action, input.EntityType, input.EntityID,
		before, after, metadata).Scan(
		&entry.ID, &entry.ActorUserID, &entry.AdminSessionID, &entry.RequestID,
		&entry.Action, &entry.EntityType, &entry.EntityID,
		&storedBefore, &storedAfter, &storedMetadata, &entry.CreatedAt,
	)
	if err != nil {
		return Entry{}, fmt.Errorf("insert admin audit: %w", err)
	}
	entry.Before = json.RawMessage(storedBefore)
	entry.After = json.RawMessage(storedAfter)
	entry.Metadata = json.RawMessage(storedMetadata)
	return entry, nil
}

// List returns a page of one record's audit history, newest first. With a
// Before cursor it returns the page that precedes the cursor, still newest
// first.
func (store *PostgresStore) List(ctx context.Context, params ListParams) ([]Entry, error) {
	if store == nil || store.executor == nil || params.validate() != nil {
		return nil, ErrInvalidAudit
	}
	limit := params.Limit
	if limit == 0 {
		limit = 50
	}
	var cursorTime any
	var cursorID any
	before := params.Before != nil
	if before {
		cursorTime = params.Before.Timestamp
		cursorID = params.Before.ID
	} else if params.After != nil {
		cursorTime = params.After.Timestamp
		cursorID = params.After.ID
	}
	order := "ORDER BY created_at DESC, id DESC"
	if before {
		order = "ORDER BY created_at, id"
	}
	rows, err := store.executor.Query(ctx, `
		SELECT id::text, actor_user_id::text, admin_session_id::text,
		       request_id, action, entity_type, entity_id::text,
		       before_json, after_json, metadata, created_at,
		       (SELECT name FROM users WHERE users.id = audit_logs.actor_user_id)
		FROM audit_logs
		WHERE entity_type = $1 AND entity_id = $2::uuid
		  AND (
		      $3::timestamptz IS NULL
		      OR (NOT $5 AND (created_at, id) < ($3::timestamptz, $4::uuid))
		      OR ($5 AND (created_at, id) > ($3::timestamptz, $4::uuid))
		  )
		`+order+`
		LIMIT $6
	`, params.EntityType, params.EntityID, cursorTime, cursorID, before, limit)
	if err != nil {
		return nil, fmt.Errorf("list admin audit history: %w", err)
	}
	defer rows.Close()

	entries := make([]Entry, 0, limit)
	for rows.Next() {
		entry, scanErr := scanEntry(rows)
		if scanErr != nil {
			return nil, scanErr
		}
		entries = append(entries, entry)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate admin audit history: %w", err)
	}
	if before {
		for left, right := 0, len(entries)-1; left < right; left, right = left+1, right-1 {
			entries[left], entries[right] = entries[right], entries[left]
		}
	}
	return entries, nil
}

// ListLog returns a page of every audited change, newest first, with the
// record each change belongs to. Organizers' own event activity shares the
// table and stays with the event.
func (store *PostgresStore) ListLog(ctx context.Context, params LogParams) ([]LogEntry, error) {
	if store == nil || store.executor == nil || params.validate() != nil {
		return nil, ErrInvalidAudit
	}
	limit := params.Limit
	if limit == 0 {
		limit = 50
	}
	var cursorTime any
	var cursorID any
	before := params.Before != nil
	if before {
		cursorTime = params.Before.Timestamp
		cursorID = params.Before.ID
	} else if params.After != nil {
		cursorTime = params.After.Timestamp
		cursorID = params.After.ID
	}
	order := "ORDER BY created_at DESC, id DESC"
	if before {
		order = "ORDER BY created_at, id"
	}
	rows, err := store.executor.Query(ctx, `
		SELECT log.id::text, log.actor_user_id::text, log.admin_session_id::text,
		       log.request_id, log.action, log.entity_type, log.entity_id::text,
		       log.before_json, log.after_json, log.metadata, log.created_at,
		       (SELECT name FROM users WHERE users.id = log.actor_user_id),
		       CASE
		           WHEN log.entity_type = 'site_role_grant' THEN 'user'
		           WHEN log.entity_type = 'school_admin' THEN 'school'
		           ELSE log.entity_type
		       END,
		       CASE
		           WHEN log.entity_type = 'site_role_grant' THEN site_role_grants.user_id
		           WHEN log.entity_type = 'school_admin' THEN school_admins.school_id
		           ELSE log.entity_id
		       END::text,
		       COALESCE(target_users.name, schools.name, games.name, clubs.name, claimed_clubs.name, club_claims.requested_name,
		                events.title, teams.name)
		FROM (
		    SELECT *
		    FROM audit_logs
		    WHERE ($1 = '' OR entity_type = $1)
		      AND (entity_type <> 'event' OR action = ANY($6::text[]))
		      AND (
		          $2::timestamptz IS NULL
		          OR (NOT $4 AND (created_at, id) < ($2::timestamptz, $3::uuid))
		          OR ($4 AND (created_at, id) > ($2::timestamptz, $3::uuid))
		      )
		    `+order+`
		    LIMIT $5
		) AS log
		LEFT JOIN site_role_grants
		    ON log.entity_type = 'site_role_grant' AND site_role_grants.id = log.entity_id
		LEFT JOIN school_admins
		    ON log.entity_type = 'school_admin' AND school_admins.id = log.entity_id
		LEFT JOIN users AS target_users
		    ON target_users.id = CASE
		        WHEN log.entity_type = 'user' THEN log.entity_id
		        WHEN log.entity_type = 'site_role_grant' THEN site_role_grants.user_id
		    END
		LEFT JOIN schools
		    ON schools.id = CASE
		        WHEN log.entity_type = 'school' THEN log.entity_id
		        WHEN log.entity_type = 'school_admin' THEN school_admins.school_id
		    END
		LEFT JOIN games
		    ON log.entity_type = 'game' AND games.id = log.entity_id
		LEFT JOIN clubs
		    ON log.entity_type = 'club' AND clubs.id = log.entity_id
		LEFT JOIN club_claims
		    ON log.entity_type = 'club_claim' AND club_claims.id = log.entity_id
		LEFT JOIN clubs AS claimed_clubs
		    ON claimed_clubs.id = club_claims.club_id
		LEFT JOIN events
		    ON log.entity_type = 'event' AND events.id = log.entity_id
		LEFT JOIN teams
		    ON log.entity_type = 'team' AND teams.id = log.entity_id
		ORDER BY log.created_at DESC, log.id DESC
	`, string(params.EntityType), cursorTime, cursorID, before, limit, []Action{ActionEventHidden, ActionEventUnhidden})
	if err != nil {
		return nil, fmt.Errorf("list admin audit log: %w", err)
	}
	defer rows.Close()

	entries := make([]LogEntry, 0, limit)
	for rows.Next() {
		var entry LogEntry
		var beforeState, afterState, metadata []byte
		if err := rows.Scan(
			&entry.ID, &entry.ActorUserID, &entry.AdminSessionID, &entry.RequestID,
			&entry.Action, &entry.EntityType, &entry.EntityID,
			&beforeState, &afterState, &metadata, &entry.CreatedAt, &entry.ActorName,
			&entry.TargetType, &entry.TargetID, &entry.TargetName,
		); err != nil {
			return nil, fmt.Errorf("scan admin audit log entry: %w", err)
		}
		entry.Before = json.RawMessage(beforeState)
		entry.After = json.RawMessage(afterState)
		entry.Metadata = json.RawMessage(metadata)
		entries = append(entries, entry)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate admin audit log: %w", err)
	}
	return entries, nil
}

func scanEntry(row pgx.Row) (Entry, error) {
	var entry Entry
	var before, after, metadata []byte
	if err := row.Scan(
		&entry.ID, &entry.ActorUserID, &entry.AdminSessionID, &entry.RequestID,
		&entry.Action, &entry.EntityType, &entry.EntityID,
		&before, &after, &metadata, &entry.CreatedAt, &entry.ActorName,
	); err != nil {
		return Entry{}, fmt.Errorf("scan admin audit entry: %w", err)
	}
	entry.Before = json.RawMessage(before)
	entry.After = json.RawMessage(after)
	entry.Metadata = json.RawMessage(metadata)
	return entry, nil
}
