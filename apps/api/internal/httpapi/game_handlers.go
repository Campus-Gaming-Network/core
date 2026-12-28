package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/games"
	"github.com/jackc/pgx/v5"
)

func (r *Router) handleGames(w http.ResponseWriter, req *http.Request) {
	if r.games == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	values := req.URL.Query()
	limit := games.DefaultSearchLimit
	if values.Has("limit") {
		var err error
		limit, err = strconv.Atoi(values.Get("limit"))
		if err != nil || limit < 1 || limit > games.MaximumSearchLimit {
			writeError(w, http.StatusBadRequest, "invalid_limit")
			return
		}
	}
	var result []games.Game
	var err error
	if values.Has("q") {
		query := strings.TrimSpace(values.Get("q"))
		if query == "" || utf8.RuneCountInString(query) > games.MaximumSearchQueryLength {
			writeError(w, http.StatusBadRequest, "invalid_game_query")
			return
		}
		result, err = r.games.Search(req.Context(), query, limit)
	} else {
		result, err = r.games.Suggested(req.Context(), time.Now(), limit)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "games_unavailable")
		return
	}
	for index := range result {
		result[index] = r.withSiteCoverURL(result[index])
	}
	setPublicCatalogCache(w)
	writeJSON(w, http.StatusOK, map[string]any{"games": result})
}

// handleGame answers GET /games/{slug}: one active game, so a page filtered by
// a game can name it without loading the whole catalog.
func (r *Router) handleGame(w http.ResponseWriter, req *http.Request) {
	if r.games == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	game, err := r.games.GetBySlug(req.Context(), req.PathValue("slug"))
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "game_not_found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "games_unavailable")
		return
	}
	setPublicCatalogCache(w)
	writeJSON(w, http.StatusOK, r.withSiteCoverURL(game))
}

type popularGames interface {
	Popular(ctx context.Context, schoolSlug string, now time.Time) ([]games.PopularGame, error)
}

func (r *Router) handlePopularGames(w http.ResponseWriter, req *http.Request) {
	if r.popularGames == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	result, err := r.popularGames.Popular(req.Context(), req.URL.Query().Get("school"), time.Now())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "games_unavailable")
		return
	}
	for index := range result {
		result[index].Game = r.withSiteCoverURL(result[index].Game)
	}
	writeJSON(w, http.StatusOK, map[string]any{"games": result})
}

func (r *Router) withSiteCoverURL(game games.Game) games.Game {
	if game.HasCover {
		game.CoverURL = strings.TrimSuffix(r.cfg.SiteURL, "/") + "/api/games/" + url.PathEscape(game.Slug) + "/cover"
	}
	return game
}

// gameCoverCacheControl lets browsers and shared caches hold a cover for a
// day. A refreshed cover is picked up when the ETag is revalidated.
const gameCoverCacheControl = "public, max-age=86400"

// handleGameCover serves the stored cover of an active game. A hidden or
// deleted game answers 404, like a game with no cover.
func (r *Router) handleGameCover(w http.ResponseWriter, req *http.Request) {
	if r.covers == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	cover, err := r.covers.Cover(req.Context(), req.PathValue("slug"), strings.Trim(req.Header.Get("If-None-Match"), `"`))
	if errors.Is(err, games.ErrCoverNotFound) {
		writeError(w, http.StatusNotFound, "game_cover_not_found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "game_cover_unavailable")
		return
	}
	w.Header().Set("Cache-Control", gameCoverCacheControl)
	w.Header().Set("ETag", `"`+cover.ETag+`"`)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if cover.Bytes == nil {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", cover.ContentType)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(cover.Bytes)
}

// handleRefreshCatalog reloads the cached school catalog immediately, so a
// direct database change does not have to wait out the refresh interval.
// Admin Console school commands refresh the catalog themselves; this endpoint
// is for operators.
//
// Guarded by a shared secret rather than an admin session so it works without
// the Admin Console. The endpoint stays disabled unless API_MAINTENANCE_TOKEN
// is set.
func (r *Router) handleRefreshCatalog(w http.ResponseWriter, req *http.Request) {
	if r.catalog == nil || r.cfg.MaintenanceToken == "" {
		http.NotFound(w, req)
		return
	}

	if !r.maintenanceTokenValid(req) {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}

	if err := r.catalog.Refresh(req.Context()); err != nil {
		slog.Error("catalog refresh failed", "error", err)
		writeError(w, http.StatusInternalServerError, "catalog_refresh_failed")
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "refreshed"})
}
