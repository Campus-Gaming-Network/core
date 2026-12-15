package teams

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/emailoutbox"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/notifications"
	"github.com/jackc/pgx/v5"
)

// Join adds the user to the team as a member and tells the owner. Joining a
// team the user already belongs to is not an error and tells no one.
func (r *PostgresRepository) Join(ctx context.Context, slug string, userID string) (Team, error) {
	slug = strings.TrimSpace(slug)
	userID = strings.TrimSpace(userID)
	if slug == "" || userID == "" {
		return Team{}, apperror.Validation("team slug and user are required")
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Team{}, fmt.Errorf("begin join team: %w", err)
	}
	defer tx.Rollback(ctx)

	// The share lock holds off a delete until the membership commits. A
	// delete that commits first makes the row stop matching, and the join
	// finds no team.
	var teamID string
	err = tx.QueryRow(ctx, `
		SELECT id::text
		FROM teams
		WHERE slug = $1
		  AND deleted_at IS NULL
		FOR SHARE
	`, slug).Scan(&teamID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Team{}, ErrTeamNotFound
	}
	if err != nil {
		return Team{}, fmt.Errorf("lock team for join: %w", err)
	}

	// An active member's row is left as it is and returns nothing, so only a
	// membership that starts here produces a notice. Its time keeps each
	// join's email apart from an earlier one's.
	var joinedAt time.Time
	err = tx.QueryRow(ctx, `
		INSERT INTO team_members (team_id, user_id, role)
		VALUES ($1::uuid, $2::uuid, 'member')
		ON CONFLICT (team_id, user_id)
		DO UPDATE SET role = 'member', deleted_at = NULL
		WHERE team_members.deleted_at IS NOT NULL
		RETURNING NOW()
	`, teamID, userID).Scan(&joinedAt)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return Team{}, fmt.Errorf("join team: %w", err)
	}
	if err == nil {
		owner, err := teamNoticeRecipient(ctx, tx, teamID, "", userID)
		if err != nil {
			return Team{}, err
		}
		if owner.UserID != userID {
			if err := notifications.Insert(ctx, tx, notifications.Input{
				UserID: owner.UserID,
				Type:   notifications.TypeTeamMemberJoined,
				Title:  "New team member",
				Body:   owner.Notice.PersonName + " joined " + owner.Notice.TeamName + ".",
				TeamID: teamID,
			}); err != nil {
				return Team{}, err
			}
			if err := owner.enqueue(ctx, tx, emailoutbox.KindTeamMemberJoined,
				fmt.Sprintf("team-member-joined:%s:%s:%d", teamID, userID, joinedAt.UnixNano())); err != nil {
				return Team{}, err
			}
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Team{}, fmt.Errorf("commit join team: %w", err)
	}

	return r.teamForViewer(ctx, slug, userID)
}

type noticeRecipient struct {
	UserID string
	// Email is empty when the recipient's account cannot receive email.
	Email  string
	Notice NoticePayload
}

// teamNoticeRecipient reads the recipient of a notice about teamID, which is
// recipientUserID or, when that is empty, the team's owner. personUserID is
// the person the notice is about.
func teamNoticeRecipient(ctx context.Context, tx pgx.Tx, teamID string, recipientUserID string, personUserID string) (noticeRecipient, error) {
	var recipient noticeRecipient
	err := tx.QueryRow(ctx, `
		SELECT recipient.id::text,
		       CASE WHEN recipient.deleted_at IS NULL AND recipient.account_status = 'active'
		            THEN recipient.email::text ELSE '' END,
		       t.name, t.slug, person.name
		FROM teams t
		JOIN users recipient ON recipient.id = COALESCE(NULLIF($2, '')::uuid, t.owner_user_id)
		JOIN users person ON person.id = $3::uuid
		WHERE t.id = $1::uuid
	`, teamID, recipientUserID, personUserID).Scan(
		&recipient.UserID, &recipient.Email,
		&recipient.Notice.TeamName, &recipient.Notice.TeamSlug, &recipient.Notice.PersonName,
	)
	if err != nil {
		return noticeRecipient{}, fmt.Errorf("load team notice: %w", err)
	}
	return recipient, nil
}

// enqueue queues the notice email of kind, unless the recipient cannot
// receive email.
func (r noticeRecipient) enqueue(ctx context.Context, tx pgx.Tx, kind string, idempotencyKey string) error {
	if r.Email == "" {
		return nil
	}
	if err := emailoutbox.Enqueue(ctx, tx, emailoutbox.Intent{
		Kind:           kind,
		Recipient:      r.Email,
		Payload:        r.Notice,
		IdempotencyKey: idempotencyKey,
	}); err != nil {
		return fmt.Errorf("enqueue %s email: %w", kind, err)
	}
	return nil
}

// MembershipRole returns the user's role on the team, or "" when the user is
// not a member or the team does not exist.
func (r *PostgresRepository) MembershipRole(ctx context.Context, slug string, userID string) (string, error) {
	var role string
	err := r.pool.QueryRow(ctx, `
		SELECT m.role
		FROM teams t
		JOIN team_members m ON m.team_id = t.id
		WHERE t.slug = $1
		  AND t.deleted_at IS NULL
		  AND m.user_id = $2::uuid
		  AND m.deleted_at IS NULL
	`, strings.TrimSpace(slug), strings.TrimSpace(userID)).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("get team membership role: %w", err)
	}
	return role, nil
}

// ListMembers returns the team's active members.
func (r *PostgresRepository) ListMembers(ctx context.Context, slug string) ([]MemberSummary, error) {
	teamID, err := r.teamIDBySlug(ctx, slug)
	if err != nil {
		return nil, err
	}
	rows, err := r.pool.Query(ctx, `
		SELECT m.user_id::text, u.name, m.role
		FROM team_members m
		JOIN users u ON u.id = m.user_id
		WHERE m.team_id = $1::uuid
		  AND m.deleted_at IS NULL
		  AND u.deleted_at IS NULL
		  AND u.account_status = 'active'
		ORDER BY CASE m.role
		           WHEN 'owner' THEN 0
		           WHEN 'captain' THEN 1
		           ELSE 2
		         END,
		         LOWER(u.name), u.id::text
	`, teamID)
	if err != nil {
		return nil, fmt.Errorf("list team members: %w", err)
	}
	defer rows.Close()

	members := []MemberSummary{}
	for rows.Next() {
		var member MemberSummary
		if err := rows.Scan(&member.UserID, &member.Name, &member.Role); err != nil {
			return nil, fmt.Errorf("scan team member: %w", err)
		}
		members = append(members, member)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate team members: %w", err)
	}
	return members, nil
}

// SetCaptain promotes or demotes a non-owner member. Only the team's owner may
// call it.
func (r *PostgresRepository) SetCaptain(ctx context.Context, slug string, ownerUserID string, memberUserID string, captain bool) (Team, error) {
	slug = strings.TrimSpace(slug)
	ownerUserID = strings.TrimSpace(ownerUserID)
	memberUserID = strings.TrimSpace(memberUserID)
	if slug == "" || ownerUserID == "" || memberUserID == "" {
		return Team{}, apperror.Validation("team slug, owner, and member are required")
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Team{}, fmt.Errorf("begin set captain: %w", err)
	}
	defer tx.Rollback(ctx)

	teamID, err := r.teamIDForOwner(ctx, tx, slug, ownerUserID)
	if err != nil {
		return Team{}, err
	}
	role, err := activeMemberRole(ctx, tx, teamID, memberUserID)
	if err != nil {
		return Team{}, err
	}
	if role == RoleOwner {
		return Team{}, ErrInvalidTeamRole
	}

	nextRole := RoleMember
	if captain {
		nextRole = RoleCaptain
	}
	if _, err := tx.Exec(ctx, `
		UPDATE team_members
		SET role = $3
		WHERE team_id = $1::uuid
		  AND user_id = $2::uuid
		  AND deleted_at IS NULL
	`, teamID, memberUserID, nextRole); err != nil {
		return Team{}, fmt.Errorf("set team captain: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Team{}, fmt.Errorf("commit set captain: %w", err)
	}

	return r.teamForViewer(ctx, slug, ownerUserID)
}

// TransferOwnership makes an active member the owner and demotes the previous
// owner to member. Only the team's owner may call it.
func (r *PostgresRepository) TransferOwnership(ctx context.Context, slug string, ownerUserID string, newOwnerUserID string) (Team, error) {
	slug = strings.TrimSpace(slug)
	ownerUserID = strings.TrimSpace(ownerUserID)
	newOwnerUserID = strings.TrimSpace(newOwnerUserID)
	if slug == "" || ownerUserID == "" || newOwnerUserID == "" {
		return Team{}, apperror.Validation("team slug, owner, and new owner are required")
	}
	if ownerUserID == newOwnerUserID {
		return Team{}, ErrInvalidTeamRole
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Team{}, fmt.Errorf("begin transfer team ownership: %w", err)
	}
	defer tx.Rollback(ctx)

	teamID, err := r.teamIDForOwner(ctx, tx, slug, ownerUserID)
	if err != nil {
		return Team{}, err
	}
	if _, err := activeMemberRole(ctx, tx, teamID, newOwnerUserID); err != nil {
		return Team{}, err
	}
	if _, err := tx.Exec(ctx, `
		UPDATE teams
		SET owner_user_id = $2::uuid
		WHERE id = $1::uuid
		  AND deleted_at IS NULL
	`, teamID, newOwnerUserID); err != nil {
		return Team{}, fmt.Errorf("transfer team ownership: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		UPDATE team_members
		SET role = CASE
			WHEN user_id = $2::uuid THEN 'owner'
			WHEN user_id = $3::uuid THEN 'member'
			WHEN role = 'owner' THEN 'member'
			ELSE role
		END
		WHERE team_id = $1::uuid
		  AND deleted_at IS NULL
	`, teamID, newOwnerUserID, ownerUserID); err != nil {
		return Team{}, fmt.Errorf("update team ownership roles: %w", err)
	}
	newOwner, err := teamNoticeRecipient(ctx, tx, teamID, newOwnerUserID, ownerUserID)
	if err != nil {
		return Team{}, err
	}
	if err := notifications.Insert(ctx, tx, notifications.Input{
		UserID: newOwnerUserID,
		Type:   notifications.TypeTeamOwnershipTransferred,
		Title:  "You own a team",
		Body:   newOwner.Notice.PersonName + " made you the owner of " + newOwner.Notice.TeamName + ".",
		TeamID: teamID,
	}); err != nil {
		return Team{}, err
	}
	var transferredAt time.Time
	if err := tx.QueryRow(ctx, `SELECT NOW()`).Scan(&transferredAt); err != nil {
		return Team{}, fmt.Errorf("read transfer time: %w", err)
	}
	if err := newOwner.enqueue(ctx, tx, emailoutbox.KindTeamOwnershipTransferred,
		fmt.Sprintf("team-ownership-transferred:%s:%s:%d", teamID, newOwnerUserID, transferredAt.UnixNano())); err != nil {
		return Team{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Team{}, fmt.Errorf("commit transfer team ownership: %w", err)
	}

	return r.teamForViewer(ctx, slug, ownerUserID)
}

// Leave ends the user's membership and returns the team as a non-member sees
// it. The owner cannot leave until they transfer ownership. A captain who
// leaves stops being one; rejoining with the password starts as a member.
func (r *PostgresRepository) Leave(ctx context.Context, slug string, userID string) (Team, error) {
	slug = strings.TrimSpace(slug)
	userID = strings.TrimSpace(userID)
	if slug == "" || userID == "" {
		return Team{}, apperror.Validation("team slug and user are required")
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Team{}, fmt.Errorf("begin leave team: %w", err)
	}
	defer tx.Rollback(ctx)

	// Lock the team so a concurrent ownership transfer cannot hand it to a
	// member who is leaving.
	var teamID string
	err = tx.QueryRow(ctx, `
		SELECT id::text
		FROM teams
		WHERE slug = $1
		  AND deleted_at IS NULL
		FOR UPDATE
	`, slug).Scan(&teamID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Team{}, ErrTeamNotFound
	}
	if err != nil {
		return Team{}, fmt.Errorf("lock team to leave: %w", err)
	}
	role, err := activeMemberRole(ctx, tx, teamID, userID)
	if err != nil {
		return Team{}, err
	}
	if role == RoleOwner {
		return Team{}, ErrOwnerCannotLeave
	}
	if err := endMembership(ctx, tx, teamID, userID); err != nil {
		return Team{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Team{}, fmt.Errorf("commit leave team: %w", err)
	}

	return r.GetBySlug(ctx, slug)
}

// RemoveMember ends another member's membership, captain or not. Only the
// team's owner may call it, and the owner cannot remove themselves. The
// removed person may rejoin with the team password.
func (r *PostgresRepository) RemoveMember(ctx context.Context, slug string, ownerUserID string, memberUserID string) (Team, error) {
	slug = strings.TrimSpace(slug)
	ownerUserID = strings.TrimSpace(ownerUserID)
	memberUserID = strings.TrimSpace(memberUserID)
	if slug == "" || ownerUserID == "" || memberUserID == "" {
		return Team{}, apperror.Validation("team slug, owner, and member are required")
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Team{}, fmt.Errorf("begin remove team member: %w", err)
	}
	defer tx.Rollback(ctx)

	teamID, err := r.teamIDForOwner(ctx, tx, slug, ownerUserID)
	if err != nil {
		return Team{}, err
	}
	role, err := activeMemberRole(ctx, tx, teamID, memberUserID)
	if err != nil {
		return Team{}, err
	}
	if role == RoleOwner {
		return Team{}, ErrInvalidTeamRole
	}
	if err := endMembership(ctx, tx, teamID, memberUserID); err != nil {
		return Team{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Team{}, fmt.Errorf("commit remove team member: %w", err)
	}

	return r.teamForViewer(ctx, slug, ownerUserID)
}

// endMembership soft-deletes an active membership and clears its captain
// role, so a later rejoin starts as a member.
func endMembership(ctx context.Context, tx pgx.Tx, teamID string, userID string) error {
	if _, err := tx.Exec(ctx, `
		UPDATE team_members
		SET deleted_at = NOW(),
		    role = 'member'
		WHERE team_id = $1::uuid
		  AND user_id = $2::uuid
		  AND deleted_at IS NULL
	`, teamID, userID); err != nil {
		return fmt.Errorf("end team membership: %w", err)
	}
	return nil
}

func activeMemberRole(ctx context.Context, queryer teamQueryer, teamID string, userID string) (string, error) {
	var role string
	err := queryer.QueryRow(ctx, `
		SELECT m.role
		FROM team_members m
		JOIN users u ON u.id = m.user_id
		WHERE m.team_id = $1::uuid
		  AND m.user_id = $2::uuid
		  AND m.deleted_at IS NULL
		  AND u.deleted_at IS NULL
		  AND u.account_status = 'active'
	`, strings.TrimSpace(teamID), strings.TrimSpace(userID)).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrTeamMemberNotFound
	}
	if err != nil {
		return "", fmt.Errorf("get team member role: %w", err)
	}
	return role, nil
}
