package events

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/emailoutbox"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/notifications"
	"github.com/jackc/pgx/v5"
)

// What an event change notice says changed.
const (
	changedTime     = "time"
	changedPlace    = "place"
	changedJoinLink = "join link"
)

// ChangePayload is the outbox payload of an event change email. Event is the
// event after the change, as its recipient may see it.
type ChangePayload struct {
	Event   Event    `json:"event"`
	UserID  string   `json:"user_id"`
	Changed []string `json:"changed"`
}

// noticeableChanges names what changed about when or where an event happens.
// A time zone on its own is left out: the event still starts at the same
// moment.
func noticeableChanges(editedFields []string) []string {
	var changed []string
	for _, change := range []struct {
		name   string
		fields []string
	}{
		{changedTime, []string{"starts_at", "ends_at"}},
		{changedPlace, []string{"format", "location_name", "address"}},
		{changedJoinLink, []string{"online_url"}},
	} {
		if slices.ContainsFunc(change.fields, func(field string) bool { return slices.Contains(editedFields, field) }) {
			changed = append(changed, change.name)
		}
	}
	return changed
}

// changeSummary says what changed, for example "The time and place of Smash
// Night changed."
func changeSummary(title string, changed []string) string {
	list := strings.Join(changed, " and ")
	if len(changed) > 2 {
		last := len(changed) - 1
		list = strings.Join(changed[:last], ", ") + ", and " + changed[last]
	}
	return "The " + list + " of " + title + " changed."
}

// notifyEventChange tells an event's attendees, other than the editor, that
// when or where it happens changed.
func (r *PostgresRepository) notifyEventChange(ctx context.Context, tx pgx.Tx, eventID, editorUserID string, editedFields []string) error {
	changed := noticeableChanges(editedFields)
	if len(changed) == 0 {
		return nil
	}
	event, err := scanEvent(tx.QueryRow(ctx, eventSelectSQL(`e.id = $1::uuid`, ``), eventID), r.now())
	if err != nil {
		return fmt.Errorf("load changed event: %w", err)
	}
	recipients, err := attendeeRecipients(ctx, tx, eventID)
	if err != nil {
		return err
	}
	for _, recipient := range recipients {
		if recipient.UserID == strings.TrimSpace(editorUserID) {
			continue
		}
		visible, visibleChanges := event, changed
		if recipient.RSVP != "" {
			visible.ViewerRSVP = &recipient.RSVP
		}
		visible.HideOnlineURLUnlessGoing()
		// Only people going can see the join link, so a new one is no news
		// to anyone else.
		if recipient.RSVP != RSVPYes {
			visibleChanges = slices.DeleteFunc(slices.Clone(changed), func(change string) bool { return change == changedJoinLink })
		}
		if len(visibleChanges) == 0 {
			continue
		}
		if err := emailoutbox.Enqueue(ctx, tx, emailoutbox.Intent{
			Kind:           emailoutbox.KindEventChange,
			Recipient:      recipient.Email,
			Payload:        ChangePayload{Event: visible, UserID: recipient.UserID, Changed: visibleChanges},
			IdempotencyKey: fmt.Sprintf("event-change:%s:%d:%s", eventID, event.Revision, recipient.UserID),
		}); err != nil {
			return fmt.Errorf("enqueue event change email: %w", err)
		}
		if err := notifications.Insert(ctx, tx, notifications.Input{
			UserID:  recipient.UserID,
			Type:    notifications.TypeEventChanged,
			Title:   "Event changed",
			Body:    changeSummary(event.Title, visibleChanges),
			EventID: eventID,
		}); err != nil {
			return err
		}
	}
	return nil
}
