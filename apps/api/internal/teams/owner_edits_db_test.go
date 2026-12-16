package teams

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
)

func TestOnlyTheOwnerEditsATeamOrResetsItsPassword(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.NewMigratedPool(t, "teamedit")
	schoolID := dbtest.InsertSchool(t, pool, "Edit School", "edit-school")
	ownerID := dbtest.InsertUser(t, pool, schoolID, "owner@example.test", "Owner")
	captainID := dbtest.InsertUser(t, pool, schoolID, "captain@example.test", "Captain")
	game := func(slug string, active bool) string {
		t.Helper()
		var id string
		if err := pool.QueryRow(ctx, `INSERT INTO games (name, slug, is_active) VALUES ($1, $1, $2) RETURNING id::text`, slug, active).Scan(&id); err != nil {
			t.Fatalf("insert game %s: %v", slug, err)
		}
		return id
	}
	chess, retired, smash := game("chess", true), game("retired", true), game("smash", true)

	var teamID string
	if err := pool.QueryRow(ctx, `
		INSERT INTO teams (owner_user_id, school_id, name, slug, description, password_hash)
		VALUES ($1::uuid, $2::uuid, 'Edit Team', 'edit-team', 'Old words', 'old-hash')
		RETURNING id::text
	`, ownerID, schoolID).Scan(&teamID); err != nil {
		t.Fatalf("insert team: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO team_members (team_id, user_id, role) VALUES ($1::uuid, $2::uuid, 'owner'), ($1::uuid, $3::uuid, 'captain')
	`, teamID, ownerID, captainID); err != nil {
		t.Fatalf("insert members: %v", err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO team_games (team_id, game_id) VALUES ($1::uuid, $2::uuid), ($1::uuid, $3::uuid)
	`, teamID, chess, retired); err != nil {
		t.Fatalf("insert team games: %v", err)
	}
	if _, err := pool.Exec(ctx, `UPDATE games SET is_active = FALSE WHERE id = $1::uuid`, retired); err != nil {
		t.Fatalf("retire game: %v", err)
	}
	repository := NewPostgresRepository(pool)
	state := func() []any {
		t.Helper()
		var name, description, hash string
		var school *string
		var games []string
		if err := pool.QueryRow(ctx, `
			SELECT t.name, t.description, t.school_id::text, t.password_hash,
			       ARRAY(SELECT g.slug FROM team_games tg JOIN games g ON g.id = tg.game_id WHERE tg.team_id = t.id ORDER BY g.slug)
			FROM teams t WHERE t.id = $1::uuid
		`, teamID).Scan(&name, &description, &school, &hash, &games); err != nil {
			t.Fatalf("read team: %v", err)
		}
		return []any{name, description, school != nil, hash, games}
	}
	edit := ProfileInput{Name: " Renamed Team ", Description: "New words", GameIDs: []string{retired, smash}}

	refusals := []struct {
		name string
		err  error
		want error
	}{
		{"captain edits", func() error { _, err := repository.UpdateProfile(ctx, "edit-team", captainID, edit); return err }(), ErrNotTeamOwner},
		{"captain resets", repository.SetPassword(ctx, "edit-team", captainID, "captain-hash"), ErrNotTeamOwner},
		{"missing team", repository.SetPassword(ctx, "no-such-team", ownerID, "owner-hash"), ErrTeamNotFound},
		{"unknown game", func() error {
			_, err := repository.UpdateProfile(ctx, "edit-team", ownerID, ProfileInput{Name: "Edit Team", GameIDs: []string{chess, "00000000-0000-4000-8000-000000000000"}})
			return err
		}(), ErrGameNotFound},
	}
	for _, refusal := range refusals {
		if !errors.Is(refusal.err, refusal.want) {
			t.Errorf("%s: error = %v, want %v", refusal.name, refusal.err, refusal.want)
		}
	}
	if got, want := state(), []any{"Edit Team", "Old words", true, "old-hash", []string{"chess", "retired"}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("team after refusals = %v, want %v", got, want)
	}

	// The retired game stays because the team already lists it; the school is
	// cleared, making the team independent.
	edited, err := repository.UpdateProfile(ctx, "edit-team", ownerID, edit)
	if err != nil {
		t.Fatalf("UpdateProfile() error = %v", err)
	}
	if err := repository.SetPassword(ctx, "edit-team", ownerID, "new-hash"); err != nil {
		t.Fatalf("SetPassword() error = %v", err)
	}
	if got, want := state(), []any{"Renamed Team", "New words", false, "new-hash", []string{"retired", "smash"}}; !reflect.DeepEqual(got, want) {
		t.Fatalf("team after edit = %v, want %v", got, want)
	}
	if edited.Slug != "edit-team" || edited.ViewerRole == nil || *edited.ViewerRole != RoleOwner {
		t.Fatalf("edited team = %+v, want the same slug seen by its owner", edited)
	}
}
