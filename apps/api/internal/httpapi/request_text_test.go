package httpapi

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/config"
)

func TestRouterRejectsURLTextPostgresCannotRead(t *testing.T) {
	handler := NewRouter(config.Config{})
	for _, target := range []string{
		"/clubs/%00", "/clubs/%FF", "/games/%00/cover", "/clubs?q=%00", "/clubs?q=%FF", "/events?%00=x",
	} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, target, nil))

		if response.Code != http.StatusBadRequest || response.Body.String() != "{\"error\":\"invalid_request\"}\n" {
			t.Errorf("%s: response = %d %s, want 400 invalid_request", target, response.Code, response.Body.String())
		}
	}
}

// Slugs are unescaped a second time after routing, so a doubly encoded NUL
// passes the check on the URL.
func TestSlugsRejectDoublyEncodedNUL(t *testing.T) {
	router := &Router{schools: &fakeSchoolRepository{}, teams: &fakeTeamRepository{}}
	for target, test := range map[string]struct {
		handle http.HandlerFunc
		code   string
	}{
		"/teams/%2500":   {router.handleTeamPath, "invalid_team_slug"},
		"/schools/%2500": {router.handleSchoolPath, "invalid_school_slug"},
	} {
		response := httptest.NewRecorder()
		test.handle(response, httptest.NewRequest(http.MethodGet, target, nil))

		if response.Code != http.StatusBadRequest || response.Body.String() != "{\"error\":\""+test.code+"\"}\n" {
			t.Errorf("%s: response = %d %s, want 400 %s", target, response.Code, response.Body.String(), test.code)
		}
	}
}
