package events

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/emaillayout"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/emailoutbox"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/notifications"
	"github.com/jackc/pgx/v5"
)

// AttendeeNotice is the outbox payload of the email that tells an attendee an
// event was hidden. It never carries the event's title or slug, which may be
// what was removed.
type AttendeeNotice struct {
	SchoolName string `json:"school_name"`
	When       string `json:"when"`
}

var eventContent = adminmutation.Content{
	Noun: "event", Kept: "RSVPs and co-organizers", Reason: "You received this email because you created this event.",
}

// How a person is involved in a hidden or restored event. Someone involved in
// more than one way gets only the message for the lowest.
const (
	involvedCreator = iota
	involvedOrganizer
	involvedAttendee
)

// moderationAudience lists everyone involved in the events e, once per event
// and involvement p. Attendees count only while the event is still to come:
// not ended before $2, and not cancelled.
var moderationAudience = `
	FROM events e
	JOIN schools s ON s.id = e.host_school_id
	CROSS JOIN LATERAL (
	    SELECT e.creator_user_id AS user_id, ` + fmt.Sprint(involvedCreator) + ` AS involved
	    UNION ALL
	    SELECT eo.user_id, ` + fmt.Sprint(involvedOrganizer) + ` FROM event_organizers eo
	    WHERE eo.event_id = e.id AND eo.role <> 'creator' AND eo.deleted_at IS NULL
	    UNION ALL
	    SELECT attendee.user_id, ` + fmt.Sprint(involvedAttendee) + ` FROM (` + attendeeIDs("e.id") + `) attendee
	    WHERE e.ends_at > $2::timestamptz AND e.deleted_at IS NOT DISTINCT FROM e.hidden_at
	) p
	JOIN users u ON u.id = p.user_id AND u.deleted_at IS NULL AND u.account_status <> 'deleted'`

// moderation is one hide or restore, as the people involved are told about it.
type moderation struct {
	TargetID string
	// EventIDs are every date the action changed.
	EventIDs []string
	// HiddenAt identifies the hide, so hiding again sends new messages.
	HiddenAt time.Time
	// Category is empty for a restore.
	Category string
}

type moderationRow struct {
	UserID    string
	Email     string
	Involved  int
	EventID   string
	Title     string
	Slug      string
	StartsAt  time.Time
	Timezone  string
	School    string
	Cancelled bool
}

// notifyModeration leaves each person involved one message, however many dates
// were changed. A suspended account gets no email.
func (r *PostgresRepository) notifyModeration(ctx context.Context, tx pgx.Tx, action moderation) error {
	rows, err := tx.Query(ctx, `
		SELECT u.id::text, CASE WHEN u.account_status = 'active' THEN u.email::text ELSE '' END, p.involved,
		       e.id::text, e.title, e.slug, e.starts_at, e.timezone, s.name, e.deleted_at IS DISTINCT FROM e.hidden_at
		`+moderationAudience+`
		WHERE e.id = ANY($1::uuid[])
		ORDER BY u.id, p.involved, e.starts_at, e.id
	`, action.EventIDs, r.now())
	if err != nil {
		return fmt.Errorf("list people to tell about moderation: %w", err)
	}
	involved, err := pgx.CollectRows(rows, pgx.RowToStructByPos[moderationRow])
	if err != nil {
		return fmt.Errorf("scan people to tell about moderation: %w", err)
	}
	for start := 0; start < len(involved); {
		first, dates, end := involved[start], 0, start
		for ; end < len(involved) && involved[end].UserID == first.UserID; end++ {
			if involved[end].Involved == first.Involved {
				dates++
			}
		}
		start = end
		if err := tellAboutModeration(ctx, tx, action, first, dates-1); err != nil {
			return err
		}
	}
	return nil
}

func tellAboutModeration(ctx context.Context, tx pgx.Tx, action moderation, person moderationRow, laterDates int) error {
	hidden := action.Category != ""
	later := ""
	if laterDates == 1 {
		later = " and 1 later date"
	} else if laterDates > 1 {
		later = fmt.Sprintf(" and %d later dates", laterDates)
	}
	when := emailTime(Event{Timezone: person.Timezone}, person.StartsAt) + later

	notice := notifications.Input{UserID: person.UserID, Type: notifications.TypeEventRestored, EventID: person.EventID}
	if hidden {
		notice.Type = notifications.TypeEventHidden
	}
	email := emailoutbox.Intent{Recipient: person.Email}
	switch person.Involved {
	case involvedCreator:
		payload := adminmutation.OwnerNotice{Name: person.Title, Slug: person.Slug, When: when, Category: action.Category}
		email.Kind = emailoutbox.KindEventRestored
		notice.Title, notice.Body = "Your event was restored", "Campus Gaming Network restored "+person.Title+later+"."
		if hidden {
			email.Kind = emailoutbox.KindEventHidden
			notice.Title, notice.Body = "Your event was removed", "Campus Gaming Network removed "+person.Title+later+". Reason: "+
				adminmutation.CategoryLabel(action.Category)+". If you think this is a mistake, contact support."
		} else if person.Cancelled {
			payload.StillCancelled = true
			notice.Body = "Campus Gaming Network restored " + person.Title + later + ". It is still cancelled."
		}
		email.Payload = payload
	case involvedOrganizer:
		notice.Title, notice.Body = "An event you help organize was restored", "Campus Gaming Network restored "+person.Title+later+"."
		if hidden {
			notice.Title, notice.Body = "An event you help organize was removed", "Campus Gaming Network removed "+person.Title+later+"."
		}
	default:
		place := "at " + person.School + " on " + when
		notice.Title, notice.Body = "Event restored", "Campus Gaming Network restored the event "+place+"."
		if hidden {
			email.Kind = emailoutbox.KindEventHiddenAttendee
			email.Payload = AttendeeNotice{SchoolName: person.School, When: when}
			notice.Title, notice.Body = "Event removed", "Campus Gaming Network removed the event "+place+"."
		}
	}
	if email.Kind != "" && email.Recipient != "" {
		email.IdempotencyKey = fmt.Sprintf("%s:%s:%d:%s", email.Kind, action.TargetID, action.HiddenAt.UnixMicro(), person.UserID)
		if err := emailoutbox.Enqueue(ctx, tx, email); err != nil {
			return fmt.Errorf("enqueue event moderation email: %w", err)
		}
	}
	return notifications.Insert(ctx, tx, notice)
}

// SendOwnerNotice emails an event's creator that a site admin hid or restored
// it and returns the provider message ID.
func (m *ResendMailer) SendOwnerNotice(ctx context.Context, recipient string, notice adminmutation.OwnerNotice, idempotencyKey string) (string, error) {
	message := eventContent.RestoredMessage(notice, eventURL(m.SiteURL, notice.Slug))
	if notice.Category != "" {
		message = eventContent.HiddenMessage(notice, m.SiteURL)
	}
	return m.sendModeration(ctx, recipient, message, idempotencyKey)
}

// SendAttendeeNotice emails an attendee that an event was hidden and returns
// the provider message ID.
func (m *ResendMailer) SendAttendeeNotice(ctx context.Context, recipient string, notice AttendeeNotice, idempotencyKey string) (string, error) {
	return m.sendModeration(ctx, recipient, attendeeNoticeMessage(notice, m.SiteURL), idempotencyKey)
}

func (m *ResendMailer) sendModeration(ctx context.Context, recipient string, message emaillayout.Message, idempotencyKey string) (string, error) {
	if m.APIKey == "" {
		if m.Logger != nil {
			m.Logger.Info("local event moderation notice")
		}
		return "local-" + idempotencyKey, nil
	}
	return m.sendMessage(ctx, recipient, message.Heading, message, "event moderation", idempotencyKey)
}

func attendeeNoticeMessage(notice AttendeeNotice, siteURL string) emaillayout.Message {
	return emaillayout.Message{
		Preview:    "An event at " + notice.SchoolName + " was removed.",
		Heading:    "An event you signed up for was removed",
		Paragraphs: []string{"Campus Gaming Network removed an event you signed up for from the site."},
		Details: []emaillayout.Detail{
			{Label: "School", Value: notice.SchoolName},
			{Label: "When", Value: notice.When},
		},
		Action: &emaillayout.Action{Label: "Find other events", URL: strings.TrimRight(siteURL, "/") + "/events"},
		Reason: "You received this email because you RSVPed to or entered this event.",
	}
}
