package events

import (
	"context"
	"fmt"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestPostgresUpdateNotifiesAttendeesOfTimeAndPlaceChanges(t *testing.T) {
	databaseURL := os.Getenv("API_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("API_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(pool.Close)

	suffix := fmt.Sprint(time.Now().UnixNano())
	schoolID := dbtest.InsertSchool(t, pool, "Change Notice School", "change-notice-"+suffix)
	users := map[string]string{}
	var userIDs, emails []string
	for _, name := range []string{"editor", "yes", "maybe", "no", "suspended"} {
		email := "change-notice-" + name + "-" + suffix + "@example.test"
		users[name] = dbtest.InsertUser(t, pool, schoolID, email, name)
		userIDs, emails = append(userIDs, users[name]), append(emails, email)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM email_outbox WHERE recipient = ANY($1)`, emails)
		_, _ = pool.Exec(ctx, `DELETE FROM events WHERE creator_user_id = $1::uuid`, users["editor"])
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = ANY($1::uuid[])`, userIDs)
		_, _ = pool.Exec(ctx, `DELETE FROM schools WHERE id = $1::uuid`, schoolID)
	})

	repository := NewPostgresRepository(pool)
	startsAt := time.Date(2037, time.March, 1, 19, 0, 0, 0, time.UTC)
	event, err := repository.Create(ctx, CreateParams{CreateInput: CreateInput{
		Title: "Chess Night", CreatorUserID: users["editor"], HostSchoolID: schoolID,
		Visibility: VisibilityPublic, Format: FormatHybrid, Audience: AudienceOpen, EventType: EventTypeGameNight,
		StartsAt: startsAt, EndsAt: startsAt.Add(time.Hour), Timezone: "UTC",
		LocationName: "Library", OnlineURL: "https://meet.example/old",
	}})
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	for name, response := range map[string]string{
		"editor": RSVPYes, "yes": RSVPYes, "maybe": RSVPMaybe, "no": RSVPNo, "suspended": RSVPYes,
	} {
		if _, err := repository.SetRSVP(ctx, RSVPInput{Slug: event.Slug, UserID: users[name], Response: response}); err != nil {
			t.Fatalf("SetRSVP(%s) error = %v", name, err)
		}
	}
	if _, err := pool.Exec(ctx, `UPDATE users SET account_status = 'suspended' WHERE id = $1::uuid`, users["suspended"]); err != nil {
		t.Fatalf("suspend user: %v", err)
	}

	type notice struct{ Name, Body, Changed, JoinLink, Place string }
	const (
		oldLink = "https://meet.example/old"
		newLink = "https://meet.example/new"
	)
	input := UpdateInput{
		Slug: event.Slug, EditorUserID: users["editor"], HostSchoolID: schoolID,
		Title: "Chess Night", Visibility: VisibilityPublic, Format: FormatHybrid,
		Audience: AudienceOpen, EventType: EventTypeGameNight,
		StartsAt: startsAt, EndsAt: startsAt.Add(time.Hour), Timezone: "UTC",
		LocationName: "Library", OnlineURL: oldLink,
	}
	for _, step := range []struct {
		name string
		edit func()
		want []notice
	}{
		{"nothing", func() {}, []notice{}},
		{"title, description, and time zone", func() {
			input.Title, input.Description, input.Timezone = "Chess Evening", "Bring a board.", "America/Chicago"
		}, []notice{}},
		{"end time", func() { input.EndsAt = startsAt.Add(2 * time.Hour) }, []notice{
			{"maybe", "The time of Chess Evening changed.", `["time"]`, "", "Library"},
			{"yes", "The time of Chess Evening changed.", `["time"]`, oldLink, "Library"},
		}},
		{"join link", func() { input.OnlineURL = newLink }, []notice{
			{"yes", "The join link of Chess Evening changed.", `["join link"]`, newLink, "Library"},
		}},
		{"time, place, and join link", func() {
			input.StartsAt, input.LocationName, input.OnlineURL = startsAt.Add(time.Hour), "Student Union", oldLink
		}, []notice{
			{"maybe", "The time and place of Chess Evening changed.", `["time", "place"]`, "", "Student Union"},
			{"yes", "The time, place, and join link of Chess Evening changed.", `["time", "place", "join link"]`, oldLink, "Student Union"},
		}},
	} {
		if _, err := pool.Exec(ctx, `DELETE FROM email_outbox WHERE recipient = ANY($1)`, emails); err != nil {
			t.Fatalf("clear outbox: %v", err)
		}
		if _, err := pool.Exec(ctx, `DELETE FROM notifications WHERE user_id = ANY($1::uuid[])`, userIDs); err != nil {
			t.Fatalf("clear inbox: %v", err)
		}
		step.edit()
		if _, err := repository.Update(ctx, UpdateParams{UpdateInput: input}); err != nil {
			t.Fatalf("Update(%s) error = %v", step.name, err)
		}
		// The full join also shows an email without an inbox notice, or the
		// reverse.
		rows, err := pool.Query(ctx, `
			SELECT u.name, COALESCE(n.body, ''), COALESCE((o.payload -> 'changed')::text, ''),
			       COALESCE(o.payload -> 'event' ->> 'online_url', ''), COALESCE(o.payload -> 'event' ->> 'location_name', '')
			FROM (SELECT * FROM email_outbox WHERE kind = 'event_change' AND recipient = ANY($1)) o
			FULL JOIN (SELECT * FROM notifications WHERE type = 'event.changed' AND user_id = ANY($2::uuid[])) n
			  ON n.user_id::text = o.payload ->> 'user_id'
			JOIN users u ON u.id = n.user_id OR u.email = o.recipient
			ORDER BY u.name
		`, emails, userIDs)
		if err != nil {
			t.Fatalf("list notices: %v", err)
		}
		got, err := pgx.CollectRows(rows, pgx.RowToStructByPos[notice])
		if err != nil {
			t.Fatalf("scan notices: %v", err)
		}
		if !reflect.DeepEqual(got, step.want) {
			t.Errorf("changing %s sent %+v, want %+v", step.name, got, step.want)
		}
	}
}
