package httpapi

import (
	"bytes"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"
)

// validText reports whether PostgreSQL can store or compare value as text. It
// rejects NUL and invalid UTF-8, so either one fails the query it reaches.
func validText(value string) bool {
	return utf8.ValidString(value) && !strings.ContainsRune(value, 0)
}

// withValidURLText answers 400 for a path or query value PostgreSQL would
// reject, so a malformed URL is the client's error rather than a 500.
func withValidURLText(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if !validText(req.URL.Path) || !validQueryText(req.URL.Query()) {
			writeError(w, http.StatusBadRequest, "invalid_request")
			return
		}
		next.ServeHTTP(w, req)
	})
}

func validQueryText(query url.Values) bool {
	for name, values := range query {
		if !validText(name) {
			return false
		}
		for _, value := range values {
			if !validText(value) {
				return false
			}
		}
	}
	return true
}

// hasEscapedNUL reports whether a JSON document contains the escape \u0000.
// encoding/json already rejects a raw NUL and replaces invalid UTF-8, so the
// escape is the only way a decoded string can hold text PostgreSQL rejects.
func hasEscapedNUL(document []byte) bool {
	for index := 0; index < len(document); index++ {
		if document[index] != '\\' {
			continue
		}
		if bytes.HasPrefix(document[index+1:], []byte("u0000")) {
			return true
		}
		// Skip the escaped character: in "\\u0000" the second backslash is text.
		index++
	}
	return false
}
