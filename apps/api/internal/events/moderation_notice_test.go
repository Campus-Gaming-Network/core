package events

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/emaillayout"
)

func TestResendMailerSendsModerationNotices(t *testing.T) {
	type email struct {
		To      []string `json:"to"`
		Subject string   `json:"subject"`
		Text    string   `json:"text"`
	}
	var sent []email
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body email
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Errorf("decode email: %v", err)
		}
		sent = append(sent, body)
		_, _ = w.Write([]byte(`{"id":"provider-id"}`))
	}))
	t.Cleanup(server.Close)
	mailer := &ResendMailer{APIKey: "key", Endpoint: server.URL, SiteURL: "https://cgn.example/"}

	const when = "Sat, Aug 15, 2026, 1:00 PM PDT and 2 later dates"
	hidden := adminmutation.OwnerNotice{Name: "Rude Cup", Slug: "rude-cup", When: when, Category: "offensive"}
	restored := adminmutation.OwnerNotice{Name: "Rude Cup", Slug: "rude-cup", When: when}
	cancelled := restored
	cancelled.StillCancelled = true
	for _, notice := range []adminmutation.OwnerNotice{hidden, restored, cancelled} {
		if _, err := mailer.SendOwnerNotice(t.Context(), "creator@example.test", notice, "key"); err != nil {
			t.Fatalf("SendOwnerNotice() error = %v", err)
		}
	}
	if _, err := mailer.SendAttendeeNotice(t.Context(), "fan@example.test", AttendeeNotice{SchoolName: "Test U", When: when}, "key"); err != nil {
		t.Fatalf("SendAttendeeNotice() error = %v", err)
	}

	const created = "You received this email because you created this event."
	name, date := emaillayout.Detail{Label: "Event", Value: "Rude Cup"}, emaillayout.Detail{Label: "When", Value: when}
	want := []email{
		{[]string{"creator@example.test"}, "Your event was removed", emaillayout.Text(emaillayout.Message{
			Heading:    "Your event was removed",
			Paragraphs: []string{"Campus Gaming Network removed your event from the site. Nobody can see or change it, including you."},
			Details:    []emaillayout.Detail{name, date, {Label: "Reason", Value: "Offensive or hateful"}},
			Action:     &emaillayout.Action{Label: "Contact support", URL: "https://cgn.example/support"},
			Notes:      []string{"If you think this is a mistake, contact support. We can restore the event with its RSVPs and co-organizers."},
			Reason:     created,
		})},
		{[]string{"creator@example.test"}, "Your event was restored", emaillayout.Text(emaillayout.Message{
			Heading:    "Your event was restored",
			Paragraphs: []string{"Campus Gaming Network put your event back on the site, with its RSVPs and co-organizers."},
			Details:    []emaillayout.Detail{name, date},
			Action:     &emaillayout.Action{Label: "View event", URL: "https://cgn.example/events/rude-cup"},
			Reason:     created,
		})},
		{[]string{"creator@example.test"}, "Your event was restored", emaillayout.Text(emaillayout.Message{
			Heading:    "Your event was restored",
			Paragraphs: []string{"Campus Gaming Network restored your event. It is still cancelled."},
			Details:    []emaillayout.Detail{name, date},
			Reason:     created,
		})},
		{[]string{"fan@example.test"}, "An event you signed up for was removed", emaillayout.Text(emaillayout.Message{
			Heading:    "An event you signed up for was removed",
			Paragraphs: []string{"Campus Gaming Network removed an event you signed up for from the site."},
			Details:    []emaillayout.Detail{{Label: "School", Value: "Test U"}, date},
			Action:     &emaillayout.Action{Label: "Find other events", URL: "https://cgn.example/events"},
			Reason:     "You received this email because you RSVPed to or entered this event.",
		})},
	}
	if !reflect.DeepEqual(sent, want) {
		t.Fatalf("emails = %+v\nwant %+v", sent, want)
	}
}
