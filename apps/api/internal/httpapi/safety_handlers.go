package httpapi

import (
	"context"
	"net/http"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/auth"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/safety"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/users"
)

type supportTicketRequest struct {
	ContactEmail string `json:"contact_email"`
	Name         string `json:"name"`
	Subject      string `json:"subject"`
	Message      string `json:"message"`
}

type reportRequest struct {
	Reason string `json:"reason"`
}

func (r *Router) handleSupportTickets(w http.ResponseWriter, req *http.Request) {
	if req.URL.Path != "/support-tickets" {
		http.NotFound(w, req)
		return
	}
	if req.Method != http.MethodPost {
		methodNotAllowed(w, http.MethodPost)
		return
	}
	if r.safety == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	if !r.allowVisitor("support-ticket", req) {
		rateLimitExceeded(w, r)
		return
	}
	key, ok := idempotencyKey(w, req)
	if !ok {
		return
	}

	var request supportTicketRequest
	if !decodeJSON(w, req, &request) {
		return
	}
	if normalizedEmail := users.NormalizeEmail(request.ContactEmail); normalizedEmail != "" &&
		!r.allowTarget("support-ticket-email:"+normalizedEmail) {
		rateLimitExceeded(w, r)
		return
	}
	userID, _ := auth.UserID(req.Context())
	ticket, err := r.safety.CreateSupportTicket(req.Context(), safety.SupportTicketInput{
		SubmitterUserID: userID,
		ContactEmail:    request.ContactEmail,
		Name:            request.Name,
		Subject:         request.Subject,
		Message:         request.Message,
		IdempotencyKey:  key,
	})
	if err != nil {
		writeApplicationError(w, err, "support_ticket_failed")
		return
	}
	writeJSON(w, http.StatusCreated, ticket)
}

func (r *Router) handleReportEvent(w http.ResponseWriter, req *http.Request, slug string) {
	r.handleReport(w, req, "report-event", func(ctx context.Context, userID, reason, key string) (safety.Report, error) {
		return r.safety.ReportEvent(ctx, userID, slug, reason, key)
	})
}

func (r *Router) handleReportUser(w http.ResponseWriter, req *http.Request, targetPublicID string) {
	r.handleReport(w, req, "report-user", func(ctx context.Context, userID, reason, key string) (safety.Report, error) {
		return r.safety.ReportUser(ctx, userID, targetPublicID, reason, key)
	})
}

func (r *Router) handleReportTeam(w http.ResponseWriter, req *http.Request, slug string) {
	r.handleReport(w, req, "report-team", func(ctx context.Context, userID, reason, key string) (safety.Report, error) {
		return r.safety.ReportTeam(ctx, userID, slug, reason, key)
	})
}

func (r *Router) handleReportClub(w http.ResponseWriter, req *http.Request) {
	slug := req.PathValue("slug")
	r.handleReport(w, req, "report-club", func(ctx context.Context, userID, reason, key string) (safety.Report, error) {
		return r.safety.ReportClub(ctx, userID, slug, reason, key)
	})
}

func (r *Router) handleReport(
	w http.ResponseWriter,
	req *http.Request,
	rateLimitName string,
	submit func(ctx context.Context, userID, reason, key string) (safety.Report, error),
) {
	if r.safety == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}
	if !r.allowAccount(rateLimitName, userID) {
		rateLimitExceeded(w, r)
		return
	}
	key, ok := idempotencyKey(w, req)
	if !ok {
		return
	}

	var request reportRequest
	if !decodeJSON(w, req, &request) {
		return
	}
	report, err := submit(req.Context(), userID, request.Reason, key)
	if err != nil {
		writeApplicationError(w, err, "report_failed")
		return
	}
	writeJSON(w, http.StatusCreated, report)
}
