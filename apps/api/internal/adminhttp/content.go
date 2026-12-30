package adminhttp

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminaccess"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminaudit"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/events"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/operations"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/teams"
)

// AdminEvents is the event store the Admin API needs: reads and the two
// moderation commands.
type AdminEvents interface {
	ListAdmin(context.Context, adminmutation.Filter) ([]events.AdminEventSummary, error)
	GetAdmin(context.Context, string) (events.AdminEvent, error)
	HideAdmin(context.Context, string, events.AdminHide) (events.AdminEvent, error)
	UnhideAdmin(context.Context, string, events.AdminUnhide) (events.AdminEvent, error)
}

// AdminTeams is the team store the Admin API needs: reads and the two
// moderation commands.
type AdminTeams interface {
	ListAdmin(context.Context, adminmutation.Filter) ([]teams.AdminTeamSummary, error)
	GetAdmin(context.Context, string) (teams.AdminTeam, error)
	HideAdmin(context.Context, string, adminmutation.HideCommand) (teams.AdminTeam, error)
	UnhideAdmin(context.Context, string, adminmutation.Command) (teams.AdminTeam, error)
}

var contentRoutes = []routePolicy{
	{Method: "GET", Path: "/admin/v1/events", Control: controlCapability, Capability: adminaccess.CapabilityEventsRead, Operation: "events.list"},
	{Method: "GET", Path: "/admin/v1/events/{id}", Control: controlCapability, Capability: adminaccess.CapabilityEventsRead, Operation: "events.get"},
	{Method: "POST", Path: "/admin/v1/events/{id}/hide", Control: controlCapability, Capability: adminaccess.CapabilityEventsManage, Mutation: true, Operation: "events.hide"},
	{Method: "POST", Path: "/admin/v1/events/{id}/unhide", Control: controlCapability, Capability: adminaccess.CapabilityEventsManage, Mutation: true, Operation: "events.unhide"},
	{Method: "GET", Path: "/admin/v1/events/{id}/audit", Control: controlCapability, Capability: adminaccess.CapabilityAuditRead, Operation: "events.audit"},
	{Method: "GET", Path: "/admin/v1/teams", Control: controlCapability, Capability: adminaccess.CapabilityTeamsRead, Operation: "teams.list"},
	{Method: "GET", Path: "/admin/v1/teams/{id}", Control: controlCapability, Capability: adminaccess.CapabilityTeamsRead, Operation: "teams.get"},
	{Method: "POST", Path: "/admin/v1/teams/{id}/hide", Control: controlCapability, Capability: adminaccess.CapabilityTeamsManage, Mutation: true, Operation: "teams.hide"},
	{Method: "POST", Path: "/admin/v1/teams/{id}/unhide", Control: controlCapability, Capability: adminaccess.CapabilityTeamsManage, Mutation: true, Operation: "teams.unhide"},
	{Method: "GET", Path: "/admin/v1/teams/{id}/audit", Control: controlCapability, Capability: adminaccess.CapabilityAuditRead, Operation: "teams.audit"},
}

// contentHandler serves the event and team moderation routes.
func (handler *Handler) contentHandler(operation routeOperation, id string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		actor, ok := ActorFromContext(req.Context())
		deps := handler.dependencies.Catalog
		if !ok || deps == nil || deps.Events == nil || deps.Teams == nil {
			writeError(w, http.StatusServiceUnavailable, "admin_unavailable")
			return
		}
		if id != "" && !validAdminUUID(id) {
			writeAdminApplicationError(w, req, adminmutation.ErrNotFound, "admin_unavailable")
			return
		}
		if req.Method == http.MethodGet {
			handler.contentRead(w, req, actor, operation, id)
			return
		}
		correlation := adminaudit.Correlation{ActorUserID: actor.UserID, AdminSessionID: actor.SessionID, RequestID: requestID(req)}
		var result any
		var err error
		switch operation {
		case "events.hide":
			var input events.AdminHide
			if err = decodeAdminJSON(w, req, &input); err != nil {
				break
			}
			input.Correlation = correlation
			result, err = deps.Events.HideAdmin(req.Context(), id, input)
		case "events.unhide":
			var input events.AdminUnhide
			if err = decodeAdminJSON(w, req, &input); err != nil {
				break
			}
			input.Correlation = correlation
			result, err = deps.Events.UnhideAdmin(req.Context(), id, input)
		case "teams.hide":
			var input adminmutation.HideCommand
			if err = decodeAdminJSON(w, req, &input); err != nil {
				break
			}
			input.Correlation = correlation
			result, err = deps.Teams.HideAdmin(req.Context(), id, input)
		case "teams.unhide":
			var input adminmutation.Command
			if err = decodeAdminJSON(w, req, &input); err != nil {
				break
			}
			input.Correlation = correlation
			result, err = deps.Teams.UnhideAdmin(req.Context(), id, input)
		default:
			http.NotFound(w, req)
			return
		}
		if err != nil {
			if errors.Is(err, adminmutation.ErrConflict) {
				if current, readErr := deps.content(req.Context(), operation, id); readErr == nil {
					writeJSON(w, http.StatusConflict, map[string]any{"error": "admin_record_conflict", "current": current})
					return
				}
			}
			writeAdminApplicationError(w, req, err, "admin_mutation_failed")
			return
		}
		writeJSON(w, http.StatusOK, result)
	})
}

// content reads the event or team that operation is about.
func (deps *CatalogDependencies) content(ctx context.Context, operation routeOperation, id string) (any, error) {
	switch operation {
	case "events.get", "events.audit", "events.hide", "events.unhide":
		return deps.Events.GetAdmin(ctx, id)
	default:
		return deps.Teams.GetAdmin(ctx, id)
	}
}

func (handler *Handler) contentRead(w http.ResponseWriter, req *http.Request, actor Actor, operation routeOperation, id string) {
	deps := handler.dependencies.Catalog
	if err := handler.recordSensitiveRead(req, actor, "admin_catalog", string(operation)); err != nil {
		writeError(w, http.StatusServiceUnavailable, "admin_security_event_unavailable")
		return
	}
	var result any
	var err error
	switch operation {
	case "events.get", "teams.get":
		result, err = deps.content(req.Context(), operation, id)
	case "events.audit", "teams.audit":
		if deps.Audit == nil {
			writeError(w, http.StatusServiceUnavailable, "admin_unavailable")
			return
		}
		if _, err = deps.content(req.Context(), operation, id); err != nil {
			break
		}
		var filter operations.AuditFilter
		if filter, err = parseAuditFilter(req.URL.Query()); err != nil {
			break
		}
		entity := adminaudit.EntityEvent
		if operation == "teams.audit" {
			entity = adminaudit.EntityTeam
		}
		var entries []adminaudit.Entry
		entries, err = deps.Audit.List(req.Context(), adminaudit.ListParams{EntityType: entity, EntityID: id, Limit: filter.Limit + 1, After: filter.After, Before: filter.Before})
		result = catalogPage("audit_entries", entries, adminmutation.Filter{Limit: filter.Limit, After: filter.After, Before: filter.Before}, func(e adminaudit.Entry) (time.Time, string) { return e.CreatedAt, e.ID })
	case "events.list":
		var filter adminmutation.Filter
		if filter, err = parseCatalogFilter(req, "when", "owner"); err != nil {
			break
		}
		filter.When = req.URL.Query().Get("when")
		query := filter
		query.Limit++
		var items []events.AdminEventSummary
		items, err = deps.Events.ListAdmin(req.Context(), query)
		result = catalogPage("events", items, filter, func(e events.AdminEventSummary) (time.Time, string) { return e.CreatedAt, e.ID })
	case "teams.list":
		var filter adminmutation.Filter
		if filter, err = parseCatalogFilter(req, "owner"); err != nil {
			break
		}
		query := filter
		query.Limit++
		var items []teams.AdminTeamSummary
		items, err = deps.Teams.ListAdmin(req.Context(), query)
		result = catalogPage("teams", items, filter, func(t teams.AdminTeamSummary) (time.Time, string) { return t.CreatedAt, t.ID })
	default:
		http.NotFound(w, req)
		return
	}
	if err != nil {
		writeAdminApplicationError(w, req, err, "admin_query_failed")
		return
	}
	writeJSON(w, http.StatusOK, result)
}
