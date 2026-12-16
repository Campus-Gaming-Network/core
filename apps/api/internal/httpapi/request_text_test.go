package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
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

func TestDecodeJSONStripsBidiControls(t *testing.T) {
	escape := func(code string) string { return `\` + "u" + code }
	body := `{"name":"abc` + string(rune(0x202E)) + `DDDD","bio":"x` + escape("202E") + `gnp.exe` + escape("2066") + `y` + escape("2069") +
		`","label":"\` + escape("202e") + ` stays text"}`
	request := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
	type fields struct {
		Name  string `json:"name"`
		Bio   string `json:"bio"`
		Label string `json:"label"`
	}
	var got fields

	if !decodeJSON(httptest.NewRecorder(), request, &got) {
		t.Fatal("decodeJSON refused the body")
	}

	want := fields{Name: "abcDDDD", Bio: "xgnp.exey", Label: escape("202e") + " stays text"}
	if got != want {
		t.Fatalf("decoded = %+v, want %+v", got, want)
	}
}
