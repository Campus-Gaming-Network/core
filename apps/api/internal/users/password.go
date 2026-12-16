package users

import (
	_ "embed"
	"strings"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
)

// MinPasswordLength is the fewest characters a new password may have.
const MinPasswordLength = 8

// commonPasswords holds the passwords of MinPasswordLength or more characters
// from SecLists' 10,000 most common (Passwords/Common-Credentials, MIT
// licensed), lower-cased, one per line.
//
//go:embed common_passwords.txt
var commonPasswordList string

var commonPasswords = func() map[string]struct{} {
	set := make(map[string]struct{})
	for _, password := range strings.Split(commonPasswordList, "\n") {
		if password != "" {
			set[password] = struct{}{}
		}
	}
	return set
}()

// ErrPasswordTooCommon rejects a new password found on the common-password
// list, ignoring case.
var ErrPasswordTooCommon = apperror.New(
	apperror.KindValidation,
	"password_too_common",
	"password is too common",
)

// ValidatePassword checks a new password at signup, reset, and change.
func ValidatePassword(password string) error {
	if len(password) < MinPasswordLength {
		return apperror.Validation("password must be at least 8 characters")
	}
	if _, common := commonPasswords[strings.ToLower(password)]; common {
		return ErrPasswordTooCommon
	}
	return nil
}
