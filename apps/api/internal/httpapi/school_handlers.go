package httpapi

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/auth"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/schools"
	"github.com/jackc/pgx/v5"
)

func (r *Router) handleSchools(w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}
	if r.schools == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}

	if req.URL.Query().Has("sort") {
		r.handlePopularSchools(w, req)
		return
	}

	params := schools.ListParams{
		Query:  req.URL.Query().Get("q"),
		State:  req.URL.Query().Get("state"),
		Offset: 0,
	}
	limit, err := parseListLimit(req.URL.Query())
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_limit")
		return
	}
	if value := req.URL.Query().Get("offset"); value != "" {
		params.Offset, err = strconv.Atoi(value)
		if err != nil || params.Offset < 0 {
			writeError(w, http.StatusBadRequest, "invalid_offset")
			return
		}
	}
	params.Limit = limit + 1
	params = schools.NormalizeListParams(params)
	result, err := r.schools.List(req.Context(), params)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "schools_unavailable")
		return
	}
	hasMore := len(result) > limit
	if hasMore {
		result = result[:limit]
	}
	payload := map[string]any{
		"schools":  result,
		"limit":    limit,
		"offset":   params.Offset,
		"has_more": hasMore,
	}
	// A list without a total still works; the page then shows no count.
	if counter, ok := r.schools.(schools.CountRepository); ok {
		if total, err := counter.Count(req.Context(), params); err == nil {
			payload["total"] = total
		}
	}

	setPublicCatalogCache(w)
	writeJSON(w, http.StatusOK, payload)
}

func (r *Router) handlePopularSchools(w http.ResponseWriter, req *http.Request) {
	values := req.URL.Query()
	if values.Get("sort") != "popular" || values.Has("q") || values.Has("state") || values.Has("offset") {
		writeError(w, http.StatusBadRequest, "invalid_sort")
		return
	}
	limit := 6
	if values.Has("limit") {
		parsed, err := strconv.Atoi(values.Get("limit"))
		if err != nil || parsed < 1 || parsed > schools.MaximumPopularLimit {
			writeError(w, http.StatusBadRequest, "invalid_limit")
			return
		}
		limit = parsed
	}
	popular, ok := r.schools.(schools.PopularRepository)
	if !ok {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	ranked, err := popular.ListPopular(req.Context(), limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "schools_unavailable")
		return
	}

	// The ranking moves with activity, so it is cached for minutes, not days.
	w.Header().Set("Cache-Control", "public, max-age=300")
	writeJSON(w, http.StatusOK, map[string]any{
		"schools":  ranked,
		"limit":    limit,
		"offset":   0,
		"has_more": false,
	})
}

func (r *Router) handleSchoolPath(w http.ResponseWriter, req *http.Request) {
	path := strings.TrimPrefix(req.URL.Path, "/schools/")
	path = strings.TrimSuffix(path, "/")
	parts := strings.Split(path, "/")
	if len(parts) == 1 && parts[0] != "" {
		if req.Method != http.MethodGet {
			methodNotAllowed(w, http.MethodGet)
			return
		}
		if r.schools == nil {
			writeError(w, http.StatusServiceUnavailable, "database_unavailable")
			return
		}
		slug, ok := pathSlug(w, parts[0], "invalid_school_slug")
		if !ok {
			return
		}
		school, err := r.schools.GetBySlug(req.Context(), slug)
		// The cached catalog reports a miss as ErrSchoolNotFound while the
		// Postgres repository surfaces pgx.ErrNoRows; both mean 404 here.
		if errors.Is(err, pgx.ErrNoRows) || errors.Is(err, schools.ErrSchoolNotFound) {
			writeError(w, http.StatusNotFound, "school_not_found")
			return
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, "school_unavailable")
			return
		}
		setPublicCatalogCache(w)
		writeJSON(w, http.StatusOK, school)
		return
	}

	if len(parts) == 2 && parts[1] == "clubs" {
		slug, ok := pathSlug(w, parts[0], "invalid_school_slug")
		if !ok {
			return
		}
		r.handleSchoolClubs(w, req, slug)
		return
	}

	if len(parts) == 2 && parts[1] == "club-requests" {
		slug, ok := pathSlug(w, parts[0], "invalid_school_slug")
		if !ok {
			return
		}
		r.handleClubRequest(w, req, slug)
		return
	}

	if len(parts) == 2 && parts[1] == "members" {
		slug, ok := pathSlug(w, parts[0], "invalid_school_slug")
		if !ok {
			return
		}
		r.handleSchoolMembers(w, req, slug)
		return
	}

	if len(parts) == 2 && parts[1] == "follow" {
		if req.Method != http.MethodPost && req.Method != http.MethodDelete {
			methodNotAllowed(w, http.MethodPost+", "+http.MethodDelete)
			return
		}
		if r.follows == nil {
			writeError(w, http.StatusServiceUnavailable, "database_unavailable")
			return
		}
		userID, err := auth.RequireUser(req.Context())
		if err != nil {
			writeError(w, http.StatusUnauthorized, "authentication_required")
			return
		}
		if !looksLikeUUID(parts[0]) || !looksLikeUUID(userID) {
			writeError(w, http.StatusBadRequest, "invalid_id")
			return
		}

		if req.Method == http.MethodPost {
			err = r.follows.Follow(req.Context(), userID, parts[0])
			if errors.Is(err, schools.ErrSchoolNotFound) {
				writeError(w, http.StatusNotFound, "school_not_found")
				return
			}
			if err != nil {
				writeError(w, http.StatusInternalServerError, "follow_failed")
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}

		if err := r.follows.Unfollow(req.Context(), userID, parts[0]); err != nil {
			writeError(w, http.StatusInternalServerError, "unfollow_failed")
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}

	http.NotFound(w, req)
}

func (r *Router) handleMySchools(w http.ResponseWriter, req *http.Request) {
	if req.URL.Path != "/me/schools" {
		http.NotFound(w, req)
		return
	}
	if req.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}
	if r.follows == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}
	if !looksLikeUUID(userID) {
		writeError(w, http.StatusBadRequest, "invalid_id")
		return
	}

	result, err := r.follows.ListFollowed(req.Context(), userID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "followed_schools_unavailable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"schools": result})
}

type schoolStats interface {
	Stats(ctx context.Context, slugs []string, now time.Time) ([]schools.Stats, error)
}

// handleSchoolStats answers GET /school-stats?school=<slug>&school=...: the
// activity counts of up to MaximumStatsSchools active schools, read in one
// query so a directory page costs one request.
func (r *Router) handleSchoolStats(w http.ResponseWriter, req *http.Request) {
	if r.schoolStats == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	slugs := req.URL.Query()["school"]
	if len(slugs) > schools.MaximumStatsSchools {
		writeError(w, http.StatusBadRequest, "too_many_schools")
		return
	}
	result := []schools.Stats{}
	if len(slugs) > 0 {
		var err error
		result, err = r.schoolStats.Stats(req.Context(), slugs, time.Now())
		if err != nil {
			writeError(w, http.StatusInternalServerError, "school_stats_unavailable")
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"stats": result})
}
