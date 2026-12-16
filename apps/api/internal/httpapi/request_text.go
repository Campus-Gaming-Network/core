package httpapi

import (
	"bytes"
	"net/http"
	"net/url"
	"strconv"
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

// stripBidiControls removes the Unicode embedding, override, and isolate
// controls (U+202A to U+202E, U+2066 to U+2069) from a JSON document, raw or
// escaped. One of them in a stored name reverses the text displayed after it,
// even outside that field, so a user can spoof filenames, flip the site's own
// sentences, or show profanity that a filter of the stored text misses.
func stripBidiControls(document []byte) []byte {
	cleaned := make([]byte, 0, len(document))
	for index := 0; index < len(document); {
		if document[index] == '\\' {
			if escape, ok := unicodeEscape(document[index:]); ok && isBidiControl(escape) {
				index += len(`\u202e`)
				continue
			}
			// Copy the escaped character whole: in "\\u202e" the second
			// backslash is text, not the start of an escape.
			end := min(index+2, len(document))
			cleaned = append(cleaned, document[index:end]...)
			index = end
			continue
		}
		character, size := utf8.DecodeRune(document[index:])
		if !isBidiControl(character) {
			cleaned = append(cleaned, document[index:index+size]...)
		}
		index += size
	}
	return cleaned
}

// unicodeEscape reads the character a JSON \uXXXX escape at the start of
// document names.
func unicodeEscape(document []byte) (rune, bool) {
	if len(document) < len(`\u202e`) || document[1] != 'u' {
		return 0, false
	}
	code, err := strconv.ParseUint(string(document[2:6]), 16, 16)
	return rune(code), err == nil
}

func isBidiControl(character rune) bool {
	return (character >= '\u202a' && character <= '\u202e') || (character >= '\u2066' && character <= '\u2069')
}
