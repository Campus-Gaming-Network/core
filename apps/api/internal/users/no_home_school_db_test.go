package users

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
)

// Every read and write that returns an account has to accept a NULL home
// school, and the profile must leave the school out instead of sending "".
func TestPostgresRepositoryAccountWithoutHomeSchool(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	pool := dbtest.NewMigratedPool(t, "users")
	repository := NewPostgresRepository(pool)

	const email = "no-school@example.test"
	created, err := repository.CreateWithVerificationToken(ctx, CreateParams{
		Email: email, PasswordHash: "hash", Name: "No School", AgeConfirmedAt: time.Now(),
	}, "raw-token", []byte("token-hash"), time.Now().Add(time.Hour))
	if err != nil {
		t.Fatalf("CreateWithVerificationToken() error = %v", err)
	}
	update := ProfileUpdate{Name: created.Name, Timezone: created.Timezone, ShowInLists: true}

	profiles := map[string]Profile{"CreateWithVerificationToken": created}
	for name, read := range map[string]func() (Profile, error){
		"Create": func() (Profile, error) {
			return repository.Create(ctx, CreateParams{
				Email: "second@example.test", PasswordHash: "hash", Name: "Second", AgeConfirmedAt: time.Now(),
			})
		},
		"FindByID":       func() (Profile, error) { return repository.FindByID(ctx, created.ID) },
		"FindByPublicID": func() (Profile, error) { return repository.FindByPublicID(ctx, created.PublicID) },
		"FindCredentialsByEmail": func() (Profile, error) {
			credentials, err := repository.FindCredentialsByEmail(ctx, email)
			return credentials.Profile, err
		},
		"UpdateProfile": func() (Profile, error) { return repository.UpdateProfile(ctx, created.ID, update) },
		"UpdateProfileWithSocialLinks": func() (Profile, error) {
			return repository.UpdateProfileWithSocialLinks(ctx, created.ID, update, nil)
		},
	} {
		profile, err := read()
		if err != nil {
			t.Fatalf("%s() error = %v", name, err)
		}
		profiles[name] = profile
	}
	for name, profile := range profiles {
		for _, value := range []any{profile, profile.Public()} {
			encoded, err := json.Marshal(value)
			if err != nil {
				t.Fatalf("encode %s: %v", name, err)
			}
			if strings.Contains(string(encoded), "home_school") {
				t.Errorf("%s response names a home school: %s", name, encoded)
			}
		}
	}

	detail, err := repository.GetAdmin(ctx, created.ID)
	if err != nil {
		t.Fatalf("GetAdmin() error = %v", err)
	}
	listed, err := repository.ListAdmin(ctx, adminmutation.Filter{Query: email, Limit: 10})
	if err != nil || len(listed) != 1 {
		t.Fatalf("ListAdmin() = %v, %v; want one account", listed, err)
	}
	for _, user := range []AdminUser{detail, listed[0]} {
		if user.HomeSchoolID != "" || user.HomeSchoolName != "" {
			t.Errorf("admin home school = %q %q, want none", user.HomeSchoolID, user.HomeSchoolName)
		}
	}
}
