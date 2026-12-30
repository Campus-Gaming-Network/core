package adminmutation

import (
	"strings"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/emaillayout"
)

// categoryLabels are the reasons an event or team can be hidden for, as its
// owner reads them. The hidden_category checks in the database hold the same
// list.
var categoryLabels = map[string]string{
	"offensive":     "Offensive or hateful",
	"harassment":    "Harassment",
	"spam":          "Spam or scam",
	"misleading":    "Misleading",
	"unsafe":        "Unsafe or illegal",
	"impersonation": "Impersonation",
	"other":         "Other",
}

// CategoryLabel returns a hide category as an owner reads it.
func CategoryLabel(category string) string { return categoryLabels[category] }

// OwnerNotice is the outbox payload of the email that tells an event's creator
// or a team's owner that a site admin hid or restored it. It never carries the
// admin's name or note.
type OwnerNotice struct {
	Name string `json:"name"`
	Slug string `json:"slug"`
	// When is an event's start, with a count of later dates; empty for a team.
	When string `json:"when,omitempty"`
	// Category is empty for a restore.
	Category string `json:"category,omitempty"`
	// StillCancelled marks a restored event that was cancelled before it was
	// hidden, so it has no page to link to.
	StillCancelled bool `json:"still_cancelled,omitempty"`
}

// Content is what an owner's email says about their kind of content.
type Content struct {
	// Noun is "event" or "team".
	Noun string
	// Kept is what a restore brings back.
	Kept string
	// Reason is the footer saying why the owner got the email.
	Reason string
}

// HiddenMessage tells an owner that a site admin hid their event or team.
func (content Content) HiddenMessage(notice OwnerNotice, siteURL string) emaillayout.Message {
	return emaillayout.Message{
		Preview:    "Campus Gaming Network removed your " + content.Noun + " from the site.",
		Heading:    "Your " + content.Noun + " was removed",
		Paragraphs: []string{"Campus Gaming Network removed your " + content.Noun + " from the site. Nobody can see or change it, including you."},
		Details:    append(content.details(notice), emaillayout.Detail{Label: "Reason", Value: CategoryLabel(notice.Category)}),
		Action:     &emaillayout.Action{Label: "Contact support", URL: strings.TrimRight(siteURL, "/") + "/support"},
		Notes:      []string{"If you think this is a mistake, contact support. We can restore the " + content.Noun + " with its " + content.Kept + "."},
		Reason:     content.Reason,
	}
}

// RestoredMessage tells an owner that a site admin restored their event or
// team. link is its public page.
func (content Content) RestoredMessage(notice OwnerNotice, link string) emaillayout.Message {
	message := emaillayout.Message{
		Preview:    "Campus Gaming Network restored your " + content.Noun + ".",
		Heading:    "Your " + content.Noun + " was restored",
		Paragraphs: []string{"Campus Gaming Network put your " + content.Noun + " back on the site, with its " + content.Kept + "."},
		Details:    content.details(notice),
		Action:     &emaillayout.Action{Label: "View " + content.Noun, URL: link},
		Reason:     content.Reason,
	}
	if notice.StillCancelled {
		message.Paragraphs = []string{"Campus Gaming Network restored your " + content.Noun + ". It is still cancelled."}
		message.Action = nil
	}
	return message
}

func (content Content) details(notice OwnerNotice) []emaillayout.Detail {
	details := []emaillayout.Detail{{Label: strings.ToUpper(content.Noun[:1]) + content.Noun[1:], Value: notice.Name}}
	if notice.When != "" {
		details = append(details, emaillayout.Detail{Label: "When", Value: notice.When})
	}
	return details
}
