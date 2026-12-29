// Package errormonitor reports unexpected API failures to Sentry.
//
// An event carries the error, a stack trace, and either the HTTP method and
// path of the request that failed or the name of the background task. It never carries headers, cookies, a query string,
// a body, or a user. Reporting does nothing until Init is given a DSN.
package errormonitor

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/redact"
	"github.com/getsentry/sentry-go"
)

// adminPathPrefix marks the Admin API. Its failures stay in the structured
// logs. The Admin Console reports its own errors, without request data.
const adminPathPrefix = "/admin/"

// Options configures reporting. An empty DSN leaves reporting disabled.
type Options struct {
	DSN         string
	Environment string
	Release     string
}

// Init starts reporting to the project named by the DSN.
func Init(options Options) error {
	if options.DSN == "" {
		return nil
	}
	if err := sentry.Init(clientOptions(options)); err != nil {
		return fmt.Errorf("initialize error monitoring: %w", err)
	}
	return nil
}

func clientOptions(options Options) sentry.ClientOptions {
	return sentry.ClientOptions{
		Dsn:         options.DSN,
		Environment: options.Environment,
		Release:     options.Release,
		// Nothing below sets request or user data. Clearing it here keeps that
		// true if a later change or an SDK integration attaches some.
		BeforeSend: func(event *sentry.Event, _ *sentry.EventHint) *sentry.Event {
			return redact.Event(event)
		},
	}
}

// Flush waits briefly for queued events to be sent before the process exits.
func Flush() {
	sentry.Flush(2 * time.Second)
}

// CapturePanic reports a value recovered from a panicking handler.
func CapturePanic(req *http.Request, recovered any) {
	if strings.HasPrefix(req.URL.Path, adminPathPrefix) {
		return
	}
	hub := sentry.CurrentHub().Clone()
	hub.Scope().SetTag("http.method", req.Method)
	hub.Scope().SetTag("http.path", req.URL.Path)
	hub.Recover(recovered)
}

// CaptureError reports an error a handler answered with a 500. The code is the
// stable error code written to the response.
func CaptureError(err error, code string) {
	hub := sentry.CurrentHub().Clone()
	hub.Scope().SetTag("error.code", code)
	hub.CaptureException(err)
}

// CaptureTaskError reports an error that ended a background task's run.
func CaptureTaskError(task string, err error) {
	hub := sentry.CurrentHub().Clone()
	hub.Scope().SetTag("task", task)
	hub.CaptureException(err)
}

// CaptureTaskPanic reports a value recovered from a background task. Call it
// from the deferred function that recovered, while the stack still shows where
// the panic began.
func CaptureTaskPanic(task string, recovered any) {
	// Sentry attaches a stack trace to errors only.
	err, ok := recovered.(error)
	if !ok {
		err = fmt.Errorf("panic: %v", recovered)
	}
	hub := sentry.CurrentHub().Clone()
	hub.Scope().SetTag("task", task)
	hub.Recover(err)
}
