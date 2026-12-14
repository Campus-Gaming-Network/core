package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestDecodeJSONStatuses(t *testing.T) {
	tests := []struct {
		name       string
		body       string
		wantStatus int
		wantBody   string
	}{
		{"oversized body", `{"name":"` + strings.Repeat("a", 1<<20) + `"}`, http.StatusRequestEntityTooLarge, `{"error":"request_too_large"}`},
		{"malformed body", `{"name":`, http.StatusBadRequest, `{"error":"invalid_json"}`},
		{"escaped NUL", `{"name":"a\u0000b"}`, http.StatusBadRequest, `{"error":"invalid_json"}`},
		{"escaped NUL after a backslash", `{"name":"\\\u0000"}`, http.StatusBadRequest, `{"error":"invalid_json"}`},
		{"unknown field", `{"other":1}`, http.StatusBadRequest, `{"error":"invalid_json"}`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			response := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodPost, "/x", strings.NewReader(tt.body))
			var destination struct {
				Name string `json:"name"`
			}

			if decodeJSON(response, request, &destination) {
				t.Fatal("decodeJSON() = true, want false")
			}
			if response.Code != tt.wantStatus || strings.TrimSpace(response.Body.String()) != tt.wantBody {
				t.Fatalf("response = %d %s, want %d %s", response.Code, response.Body.String(), tt.wantStatus, tt.wantBody)
			}
		})
	}
}

func TestDecodeJSONKeepsALiteralBackslashBeforeU0000(t *testing.T) {
	var destination struct {
		Name string `json:"name"`
	}
	request := httptest.NewRequest(http.MethodPost, "/x", strings.NewReader(`{"name":"\\u0000"}`))

	if !decodeJSON(httptest.NewRecorder(), request, &destination) || destination.Name != `\u0000` {
		t.Fatalf("decodeJSON() name = %q, want the literal text", destination.Name)
	}
}
