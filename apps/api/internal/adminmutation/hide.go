package adminmutation

import (
	"context"
	"fmt"
	"slices"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/jackc/pgx/v5"
)

// ErrOwnerDeleted refuses to restore an event or team whose owner has deleted
// their account, which would leave it with nobody to run it.
var ErrOwnerDeleted = apperror.New(apperror.KindConflict, "content_owner_deleted", "the owner's account has been deleted")

// hideCategories are the reasons an event or team can be hidden for. The
// hidden_category checks in the database hold the same list.
var hideCategories = []string{"offensive", "harassment", "spam", "misleading", "unsafe", "impersonation", "other"}

// HideCommand hides an event or team. Category is the reason its owner may be
// told; Reason stays with site admins.
type HideCommand struct {
	Command
	Category string `json:"category"`
}

// Validate checks the command without touching the database.
func (command HideCommand) Validate() error {
	if !slices.Contains(hideCategories, command.Category) {
		return apperror.Validation("invalid hide category")
	}
	return command.Command.Validate(true)
}

// RequireOwner returns ErrOwnerDeleted when userID has deleted their account,
// and otherwise keeps them from deleting it until tx ends.
func RequireOwner(ctx context.Context, tx pgx.Tx, userID string) error {
	var deleted bool
	if err := tx.QueryRow(ctx, `
		SELECT deleted_at IS NOT NULL OR account_status = 'deleted' FROM users WHERE id = $1::uuid FOR SHARE
	`, userID).Scan(&deleted); err != nil {
		return fmt.Errorf("check content owner: %w", err)
	}
	if deleted {
		return ErrOwnerDeleted
	}
	return nil
}
