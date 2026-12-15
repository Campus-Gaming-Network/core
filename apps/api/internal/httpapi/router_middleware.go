package httpapi

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"runtime/debug"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminhttp"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/errormonitor"
)

type statusRecorder struct {
	http.ResponseWriter
	status int
}

// WriteHeader records the first status written, then passes it on.
func (recorder *statusRecorder) WriteHeader(status int) {
	if recorder.status == 0 {
		recorder.status = status
	}
	recorder.ResponseWriter.WriteHeader(status)
}

// Write records an implicit 200 when no status was written first.
func (recorder *statusRecorder) Write(body []byte) (int, error) {
	if recorder.status == 0 {
		recorder.status = http.StatusOK
	}
	return recorder.ResponseWriter.Write(body)
}

// Unwrap lets http.ResponseController reach the underlying writer.
func (recorder *statusRecorder) Unwrap() http.ResponseWriter { return recorder.ResponseWriter }

// maximumLoggedPathRunes bounds an unmatched request path in the access log so
// a hostile client cannot write arbitrarily long values into it.
const maximumLoggedPathRunes = 200

// withRequestLogging writes one structured line per request: method, the
// Admin API route template (or a bounded raw path elsewhere), status, request
// id, verified actor, and duration. It never logs headers, cookies, query
// strings, or bodies. An Admin API request that fails with a 5xx is logged at
// error level with a stable error class for alerting.
func withRequestLogging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		start := time.Now()
		info := &adminhttp.RequestInfo{}
		req = req.WithContext(adminhttp.ContextWithRequestInfo(req.Context(), info))
		recorder := &statusRecorder{ResponseWriter: w}
		next.ServeHTTP(recorder, req)

		status := recorder.status
		if status == 0 {
			status = http.StatusOK
		}
		path := info.Route
		if path == "" {
			path = req.URL.Path
			if runes := []rune(path); len(runes) > maximumLoggedPathRunes {
				path = string(runes[:maximumLoggedPathRunes])
			}
		}
		attributes := []any{
			"method", req.Method,
			"path", path,
			"status", status,
			"request_id", w.Header().Get(adminhttp.RequestIDHeader),
			"duration_ms", time.Since(start).Milliseconds(),
		}
		if info.ActorID != "" {
			attributes = append(attributes, "actor_id", info.ActorID)
		}
		if info.Route != "" && status >= http.StatusInternalServerError {
			errorClass := info.ErrorClass
			if errorClass == "" {
				errorClass = adminhttp.ErrorClassInternal
			}
			slog.Error("admin request failed", append(attributes, "error_class", errorClass)...)
			return
		}
		slog.Info("request", attributes...)
	})
}

// withSecurityHeaders sets restrictive defaults on every response. The API
// serves JSON and images to the web apps, never documents, so nothing here may
// be framed, sniffed, or script-bearing, and a response is not cached unless
// its handler opts in. Handlers replace any of these with Header().Set.
func withSecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		header := w.Header()
		header.Set("Cache-Control", "no-store")
		header.Set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		header.Set("Referrer-Policy", "no-referrer")
		header.Set("X-Content-Type-Options", "nosniff")
		header.Set("X-Frame-Options", "DENY")
		next.ServeHTTP(w, req)
	})
}

// withPanicRecovery turns a panicking handler into a JSON 500.
//
// net/http already recovers handler panics so the process survives, but it
// abruptly closes the connection without a response and reports the panic to
// the server's default logger rather than slog. That leaves the BFF seeing a
// transport failure instead of an API error, and the panic outside the
// structured logs.
func withPanicRecovery(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		defer func() {
			recovered := recover()
			if recovered == nil {
				return
			}
			// http.ErrAbortHandler is the documented way to abort a response on
			// purpose; passing it along preserves that behavior.
			if err, ok := recovered.(error); ok && errors.Is(err, http.ErrAbortHandler) {
				panic(recovered)
			}

			slog.Error("panic recovered",
				"panic", fmt.Sprint(recovered),
				"method", req.Method,
				"path", req.URL.Path,
				"stack", string(debug.Stack()),
			)
			errormonitor.CapturePanic(req, recovered)
			writeError(w, http.StatusInternalServerError, "internal_error")
		}()

		next.ServeHTTP(w, req)
	})
}
