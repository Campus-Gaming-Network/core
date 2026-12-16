package teams

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/jackc/pgx/v5/pgconn"
)

// UpdateProfile replaces the details of the team ownerUserID owns. A school
// must be active unless it is the one the team already has, and a game must
// be playable unless the team already lists it, so saving an unchanged form
// never fails over a school or game a site admin retired since.
func (r *PostgresRepository) UpdateProfile(ctx context.Context, slug string, ownerUserID string, input ProfileInput) (Team, error) {
	if err := ValidateProfileInput(input); err != nil {
		return Team{}, err
	}
	input.Name = strings.TrimSpace(input.Name)
	input.Description = strings.TrimSpace(input.Description)
	input.SchoolID = strings.TrimSpace(input.SchoolID)
	input.GameIDs = normalizeIDs(input.GameIDs)
	if input.SchoolID != "" && !adminmutation.UUID(input.SchoolID) {
		return Team{}, ErrSchoolNotFound
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Team{}, fmt.Errorf("begin team profile edit: %w", err)
	}
	defer tx.Rollback(ctx)

	teamID, err := r.teamIDForOwner(ctx, tx, slug, ownerUserID)
	if err != nil {
		return Team{}, err
	}
	tag, err := tx.Exec(ctx, `
		UPDATE teams t
		SET name = $2, description = $3, school_id = input.school_id
		FROM (SELECT NULLIF($4, '')::uuid AS school_id) input
		WHERE t.id = $1::uuid
		  AND (input.school_id IS NULL
		       OR input.school_id IS NOT DISTINCT FROM t.school_id
		       OR EXISTS (SELECT 1 FROM schools s WHERE s.id = input.school_id AND s.deleted_at IS NULL AND s.is_active = TRUE))
	`, teamID, input.Name, input.Description, input.SchoolID)
	// The catalog guard refuses a school a site admin deleted, even the
	// team's own.
	if pgErr := (*pgconn.PgError)(nil); errors.As(err, &pgErr) && pgErr.Code == "23503" {
		return Team{}, ErrSchoolNotFound
	}
	if err != nil {
		return Team{}, fmt.Errorf("update team profile: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return Team{}, ErrSchoolNotFound
	}
	if _, err := tx.Exec(ctx, `
		DELETE FROM team_games WHERE team_id = $1::uuid AND NOT (game_id::text = ANY($2))
	`, teamID, input.GameIDs); err != nil {
		return Team{}, fmt.Errorf("remove team games: %w", err)
	}
	if _, err := insertTeamGames(ctx, tx, teamID, input.GameIDs); err != nil {
		return Team{}, err
	}
	var listed int
	if err := tx.QueryRow(ctx, `SELECT COUNT(*) FROM team_games WHERE team_id = $1::uuid`, teamID).Scan(&listed); err != nil {
		return Team{}, fmt.Errorf("count team games: %w", err)
	}
	if listed != len(input.GameIDs) {
		return Team{}, ErrGameNotFound
	}
	if err := tx.Commit(ctx); err != nil {
		return Team{}, fmt.Errorf("commit team profile edit: %w", err)
	}
	return r.teamForViewer(ctx, slug, ownerUserID)
}

// SetPassword replaces the join password of the team ownerUserID owns.
// Current members stay; only new joins need the new password.
func (r *PostgresRepository) SetPassword(ctx context.Context, slug string, ownerUserID string, passwordHash string) error {
	if strings.TrimSpace(passwordHash) == "" {
		return apperror.Validation("team password hash is required")
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin team password reset: %w", err)
	}
	defer tx.Rollback(ctx)

	teamID, err := r.teamIDForOwner(ctx, tx, slug, ownerUserID)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE teams SET password_hash = $2 WHERE id = $1::uuid`, teamID, passwordHash); err != nil {
		return fmt.Errorf("update team password: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit team password reset: %w", err)
	}
	return nil
}
