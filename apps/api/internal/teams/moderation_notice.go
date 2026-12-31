package teams

import (
	"context"
	"fmt"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/emailoutbox"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/notifications"
	"github.com/jackc/pgx/v5"
)

var teamContent = adminmutation.Content{
	Noun: "team", Kept: "members", Reason: "You received this email because you own this team.",
}

// teamAudience lists a team t's owner and members, each once.
const teamAudience = `
	FROM teams t
	LEFT JOIN schools s ON s.id = t.school_id
	JOIN users u ON u.deleted_at IS NULL AND u.account_status <> 'deleted'
	 AND (u.id = t.owner_user_id OR EXISTS (
	     SELECT 1 FROM team_members m WHERE m.team_id = t.id AND m.user_id = u.id AND m.deleted_at IS NULL))`

// notifyModeration tells a team's owner by email and inbox, and its members by
// inbox, that a site admin hid it, or restored it when category is empty.
// Members never see the team's name, which may be what was removed. hiddenAt
// identifies the hide, so hiding again sends new messages.
func notifyModeration(ctx context.Context, tx pgx.Tx, id string, category string, hiddenAt time.Time) error {
	rows, err := tx.Query(ctx, `
		SELECT u.id::text, CASE WHEN u.account_status = 'active' THEN u.email::text ELSE '' END,
		       u.id = t.owner_user_id, t.name, t.slug, COALESCE(s.name, '')
		`+teamAudience+`
		WHERE t.id = $1::uuid
		ORDER BY u.id
	`, id)
	if err != nil {
		return fmt.Errorf("list people to tell about team moderation: %w", err)
	}
	people, err := pgx.CollectRows(rows, pgx.RowToStructByPos[struct {
		UserID string
		Email  string
		Owner  bool
		Name   string
		Slug   string
		School string
	}])
	if err != nil {
		return fmt.Errorf("scan people to tell about team moderation: %w", err)
	}
	kind, noticeType, outcome := emailoutbox.KindTeamRestored, notifications.TypeTeamRestored, "restored"
	if category != "" {
		kind, noticeType, outcome = emailoutbox.KindTeamHidden, notifications.TypeTeamHidden, "removed"
	}
	for _, person := range people {
		notice := notifications.Input{UserID: person.UserID, Type: noticeType, TeamID: id}
		if person.Owner {
			notice.Title, notice.Body = "Your team was restored", "Campus Gaming Network restored "+person.Name+"."
			if category != "" {
				notice.Title, notice.Body = "Your team was removed", "Campus Gaming Network removed "+person.Name+". Reason: "+
					adminmutation.CategoryLabel(category)+". If you think this is a mistake, contact support."
			}
		} else {
			team := "a team you belong to"
			if person.School != "" {
				team += " at " + person.School
			}
			notice.Title, notice.Body = "Team "+outcome, "Campus Gaming Network "+outcome+" "+team+"."
		}
		if person.Owner && person.Email != "" {
			if err := emailoutbox.Enqueue(ctx, tx, emailoutbox.Intent{
				Kind: kind, Recipient: person.Email,
				Payload:        adminmutation.OwnerNotice{Name: person.Name, Slug: person.Slug, Category: category},
				IdempotencyKey: fmt.Sprintf("%s:%s:%d:%s", kind, id, hiddenAt.UnixMicro(), person.UserID),
			}); err != nil {
				return fmt.Errorf("enqueue team moderation email: %w", err)
			}
		}
		if err := notifications.Insert(ctx, tx, notice); err != nil {
			return err
		}
	}
	return nil
}

// SendOwnerNotice emails a team's owner that a site admin hid or restored it
// and returns the provider message ID.
func (m *ResendMailer) SendOwnerNotice(ctx context.Context, recipient string, notice adminmutation.OwnerNotice, idempotencyKey string) (string, error) {
	message := teamContent.RestoredMessage(notice, teamURL(m.SiteURL, notice.Slug))
	if notice.Category != "" {
		message = teamContent.HiddenMessage(notice, m.SiteURL)
	}
	return m.sendMessage(ctx, recipient, message.Heading, message, "team moderation", idempotencyKey)
}
