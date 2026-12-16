package httpapi

import (
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/auth"
	teamstore "github.com/Campus-Gaming-Network/core/apps/api/internal/teams"
	"github.com/jackc/pgx/v5"
)

type createTeamRequest struct {
	Name        string   `json:"name"`
	Description string   `json:"description"`
	SchoolID    string   `json:"school_id"`
	GameIDs     []string `json:"game_ids"`
	Password    string   `json:"password"`
	pickedGames
}

type joinTeamRequest struct {
	Password string `json:"password"`
}

type setTeamCaptainRequest struct {
	UserID  string `json:"user_id"`
	Captain bool   `json:"captain"`
}

type transferTeamOwnershipRequest struct {
	NewOwnerUserID string `json:"new_owner_user_id"`
}

type removeTeamMemberRequest struct {
	UserID string `json:"user_id"`
}

type editTeamProfileRequest struct {
	Name        string   `json:"name"`
	Description string   `json:"description"`
	SchoolID    string   `json:"school_id"`
	GameIDs     []string `json:"game_ids"`
	pickedGames
}

type resetTeamPasswordRequest struct {
	Password string `json:"password"`
}

func (r *Router) handleTeams(w http.ResponseWriter, req *http.Request) {
	if req.URL.Path != "/teams" {
		http.NotFound(w, req)
		return
	}
	if req.Method == http.MethodPost {
		r.handleCreateTeam(w, req)
		return
	}
	if req.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet+", "+http.MethodPost)
		return
	}
	if r.teams == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}

	limit, err := parseListLimit(req.URL.Query())
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_limit")
		return
	}
	// An unknown order is the default. The name order's cursors are key
	// cursors, which the default's timestamp cursors reject, and the reverse.
	params := teamstore.ListParams{
		Sort:       req.URL.Query().Get("sort"),
		GameSlug:   req.URL.Query().Get("game"),
		SchoolSlug: req.URL.Query().Get("school"),
		Limit:      limit + 1,
	}
	params = teamstore.NormalizeListParams(params)
	if params.Sort == teamstore.SortName {
		params.AfterKey, params.BeforeKey, err = parseKeyListCursors(req.URL.Query())
	} else {
		params.After, params.Before, err = parseListCursors(req.URL.Query())
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_cursor")
		return
	}
	result, err := r.teams.ListPublic(req.Context(), params)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "teams_unavailable")
		return
	}
	count, countCapped, err := r.teams.CountPublic(req.Context(), params)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "teams_unavailable")
		return
	}
	var page cursorPage[teamstore.Team]
	if params.Sort == teamstore.SortName {
		page = makeKeyCursorPage(result, limit, params.AfterKey, params.BeforeKey, func(team teamstore.Team) (string, string) {
			return team.Slug, team.ID
		})
	} else {
		page = makeCursorPage(result, limit, params.After, params.Before, func(team teamstore.Team) (time.Time, string) {
			return team.CreatedAt, team.ID
		})
	}

	payload := map[string]any{
		"teams":        page.Items,
		"sort":         params.Sort,
		"count":        count,
		"count_capped": countCapped,
		"limit":        limit,
		"has_more":     page.HasMore,
		"has_previous": page.HasPrevious,
	}
	if page.NextCursor != "" {
		payload["next_cursor"] = page.NextCursor
	}
	if page.PreviousCursor != "" {
		payload["previous_cursor"] = page.PreviousCursor
	}
	writeJSON(w, http.StatusOK, payload)
}

func (r *Router) handleMyTeams(w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}
	if r.teams == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}

	limit := 10
	if value := req.URL.Query().Get("limit"); value != "" {
		limit, err = strconv.Atoi(value)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid_limit")
			return
		}
	}
	if limit < 1 || limit > 25 {
		limit = 10
	}
	result, err := r.teams.ListForUser(req.Context(), userID, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "teams_unavailable")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"teams": result,
		"limit": limit,
	})
}

func (r *Router) handleCreateTeam(w http.ResponseWriter, req *http.Request) {
	if r.teams == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}
	if !r.allowAccount("team-create", userID) {
		rateLimitExceeded(w, r)
		return
	}
	key, ok := idempotencyKey(w, req)
	if !ok {
		return
	}

	var request createTeamRequest
	if !decodeJSON(w, req, &request) {
		return
	}

	if !r.checkPickedGames(w, userID, request.pickedGames) {
		return
	}
	input := teamstore.CreateInput{
		Name:           request.Name,
		Description:    request.Description,
		OwnerUserID:    userID,
		SchoolID:       request.SchoolID,
		GameIDs:        request.GameIDs,
		Password:       request.Password,
		IdempotencyKey: key,
	}
	if request.pickedGames.pending() {
		input.GameIDs = append(input.GameIDs, pendingGameID)
	}
	if err := teamstore.ValidateCreateInput(input); err != nil {
		writeApplicationError(w, err, "team_create_failed")
		return
	}
	// Picked games are imported only once the rest of the request is valid.
	if input.GameIDs, ok = r.resolvePickedGames(w, req, request.GameIDs, request.pickedGames); !ok {
		return
	}

	passwordHash, err := auth.HashPassword(input.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "team_create_failed")
		return
	}
	team, err := r.teams.Create(req.Context(), teamstore.CreateParams{
		CreateInput:  input,
		PasswordHash: passwordHash,
	})
	if err != nil {
		writeApplicationError(w, err, "team_create_failed")
		return
	}
	writeJSON(w, http.StatusCreated, team)
}

func (r *Router) handleTeamPath(w http.ResponseWriter, req *http.Request) {
	if r.teams == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	parts, err := pathParts(req.URL.Path, "/teams/")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_team_slug")
		return
	}
	if len(parts) == 2 && parts[1] == "report" {
		if req.Method != http.MethodPost {
			methodNotAllowed(w, http.MethodPost)
			return
		}
		r.handleReportTeam(w, req, parts[0])
		return
	}
	if len(parts) == 2 && parts[1] == "join" {
		if req.Method != http.MethodPost {
			methodNotAllowed(w, http.MethodPost)
			return
		}
		r.handleJoinTeam(w, req, parts[0])
		return
	}
	if len(parts) == 2 && parts[1] == "captains" {
		if req.Method != http.MethodPost {
			methodNotAllowed(w, http.MethodPost)
			return
		}
		r.handleSetTeamCaptain(w, req, parts[0])
		return
	}
	if len(parts) == 2 && parts[1] == "transfer-ownership" {
		if req.Method != http.MethodPost {
			methodNotAllowed(w, http.MethodPost)
			return
		}
		r.handleTransferTeamOwnership(w, req, parts[0])
		return
	}
	if len(parts) == 2 && parts[1] == "leave" {
		if req.Method != http.MethodPost {
			methodNotAllowed(w, http.MethodPost)
			return
		}
		r.handleLeaveTeam(w, req, parts[0])
		return
	}
	if len(parts) == 2 && parts[1] == "profile" {
		if req.Method != http.MethodPost {
			methodNotAllowed(w, http.MethodPost)
			return
		}
		r.handleEditTeamProfile(w, req, parts[0])
		return
	}
	if len(parts) == 2 && parts[1] == "password" {
		if req.Method != http.MethodPost {
			methodNotAllowed(w, http.MethodPost)
			return
		}
		r.handleResetTeamPassword(w, req, parts[0])
		return
	}
	if len(parts) == 2 && parts[1] == "remove-member" {
		if req.Method != http.MethodPost {
			methodNotAllowed(w, http.MethodPost)
			return
		}
		r.handleRemoveTeamMember(w, req, parts[0])
		return
	}
	if len(parts) == 2 && parts[1] == "members" {
		r.handleTeamMembers(w, req, parts[0])
		return
	}
	if len(parts) != 1 || parts[0] == "" {
		http.NotFound(w, req)
		return
	}
	if req.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}
	slug := parts[0]
	team, err := r.teams.GetBySlug(req.Context(), slug)
	if errors.Is(err, pgx.ErrNoRows) || errors.Is(err, teamstore.ErrTeamNotFound) {
		writeError(w, http.StatusNotFound, "team_not_found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "team_unavailable")
		return
	}
	if err := r.decorateTeamForViewer(req, slug, &team); err != nil {
		writeError(w, http.StatusInternalServerError, "team_unavailable")
		return
	}
	writeJSON(w, http.StatusOK, team)
}

func (r *Router) handleJoinTeam(w http.ResponseWriter, req *http.Request, slug string) {
	if r.teams == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}
	if !r.allowAccount("team-join:"+slug, userID) {
		rateLimitExceeded(w, r)
		return
	}

	var request joinTeamRequest
	if !decodeJSON(w, req, &request) {
		return
	}
	passwordHash, err := r.teams.PasswordHash(req.Context(), slug)
	if errors.Is(err, teamstore.ErrTeamNotFound) {
		writeError(w, http.StatusNotFound, "team_not_found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "team_join_failed")
		return
	}
	if !auth.ComparePassword(passwordHash, strings.TrimSpace(request.Password)) {
		writeError(w, http.StatusUnauthorized, "invalid_team_password")
		return
	}
	team, err := r.teams.Join(req.Context(), slug, userID)
	if err != nil {
		writeApplicationError(w, err, "team_join_failed")
		return
	}
	writeJSON(w, http.StatusOK, team)
}

func (r *Router) handleSetTeamCaptain(w http.ResponseWriter, req *http.Request, slug string) {
	if r.teams == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}

	var request setTeamCaptainRequest
	if !decodeJSON(w, req, &request) {
		return
	}
	if !looksLikeUUID(strings.TrimSpace(request.UserID)) {
		writeError(w, http.StatusBadRequest, "invalid_id")
		return
	}
	team, err := r.teams.SetCaptain(req.Context(), slug, userID, request.UserID, request.Captain)
	if err != nil {
		writeApplicationError(w, err, "team_captain_failed")
		return
	}
	writeJSON(w, http.StatusOK, team)
}

func (r *Router) handleTransferTeamOwnership(w http.ResponseWriter, req *http.Request, slug string) {
	if r.teams == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}

	var request transferTeamOwnershipRequest
	if !decodeJSON(w, req, &request) {
		return
	}
	if !looksLikeUUID(strings.TrimSpace(request.NewOwnerUserID)) {
		writeError(w, http.StatusBadRequest, "invalid_id")
		return
	}
	team, err := r.teams.TransferOwnership(req.Context(), slug, userID, request.NewOwnerUserID)
	if err != nil {
		writeApplicationError(w, err, "team_transfer_failed")
		return
	}
	writeJSON(w, http.StatusOK, team)
}

func (r *Router) handleLeaveTeam(w http.ResponseWriter, req *http.Request, slug string) {
	if r.teams == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}
	team, err := r.teams.Leave(req.Context(), slug, userID)
	if err != nil {
		writeApplicationError(w, err, "team_leave_failed")
		return
	}
	writeJSON(w, http.StatusOK, team)
}

func (r *Router) handleRemoveTeamMember(w http.ResponseWriter, req *http.Request, slug string) {
	if r.teams == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}

	var request removeTeamMemberRequest
	if !decodeJSON(w, req, &request) {
		return
	}
	if !looksLikeUUID(strings.TrimSpace(request.UserID)) {
		writeError(w, http.StatusBadRequest, "invalid_id")
		return
	}
	team, err := r.teams.RemoveMember(req.Context(), slug, userID, request.UserID)
	if err != nil {
		writeApplicationError(w, err, "team_remove_member_failed")
		return
	}
	writeJSON(w, http.StatusOK, team)
}

func (r *Router) handleEditTeamProfile(w http.ResponseWriter, req *http.Request, slug string) {
	if r.teams == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}
	var request editTeamProfileRequest
	if !decodeJSON(w, req, &request) {
		return
	}
	if !r.checkPickedGames(w, userID, request.pickedGames) {
		return
	}
	input := teamstore.ProfileInput{
		Name:        request.Name,
		Description: request.Description,
		SchoolID:    request.SchoolID,
		GameIDs:     request.GameIDs,
	}
	if request.pickedGames.pending() {
		input.GameIDs = append(input.GameIDs, pendingGameID)
	}
	if err := teamstore.ValidateProfileInput(input); err != nil {
		writeApplicationError(w, err, "team_edit_failed")
		return
	}
	// Picked games are imported into the catalog, so only the owner's edit
	// may import them; UpdateProfile checks ownership for everything else.
	if len(request.IGDBGameIDs) > 0 || strings.TrimSpace(request.OtherGame) != "" {
		role, err := r.teams.MembershipRole(req.Context(), slug, userID)
		if err != nil {
			writeApplicationError(w, err, "team_edit_failed")
			return
		}
		if role != teamstore.RoleOwner {
			writeApplicationError(w, teamstore.ErrNotTeamOwner, "team_edit_failed")
			return
		}
	}
	var ok bool
	if input.GameIDs, ok = r.resolvePickedGames(w, req, request.GameIDs, request.pickedGames); !ok {
		return
	}
	team, err := r.teams.UpdateProfile(req.Context(), slug, userID, input)
	if err != nil {
		writeApplicationError(w, err, "team_edit_failed")
		return
	}
	writeJSON(w, http.StatusOK, team)
}

func (r *Router) handleResetTeamPassword(w http.ResponseWriter, req *http.Request, slug string) {
	if r.teams == nil {
		writeError(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	userID, err := auth.RequireUser(req.Context())
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}
	var request resetTeamPasswordRequest
	if !decodeJSON(w, req, &request) {
		return
	}
	if err := teamstore.ValidateJoinPassword(request.Password); err != nil {
		writeApplicationError(w, err, "team_password_reset_failed")
		return
	}
	passwordHash, err := auth.HashPassword(request.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "team_password_reset_failed")
		return
	}
	if err := r.teams.SetPassword(req.Context(), slug, userID, passwordHash); err != nil {
		writeApplicationError(w, err, "team_password_reset_failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (r *Router) decorateTeamForViewer(req *http.Request, slug string, team *teamstore.Team) error {
	userID, ok := auth.UserID(req.Context())
	if !ok || !looksLikeUUID(userID) {
		return nil
	}
	role, err := r.teams.MembershipRole(req.Context(), slug, userID)
	if err != nil {
		return err
	}
	if role != "" {
		team.ViewerRole = &role
	}
	if role == teamstore.RoleOwner {
		members, err := r.teams.ListMembers(req.Context(), slug)
		if err != nil {
			return err
		}
		team.Members = members
	}
	return nil
}

func pathParts(path string, prefix string) ([]string, error) {
	trimmed := strings.TrimPrefix(path, prefix)
	trimmed = strings.TrimSuffix(trimmed, "/")
	if trimmed == "" {
		return nil, nil
	}
	rawParts := strings.Split(trimmed, "/")
	parts := make([]string, 0, len(rawParts))
	for _, part := range rawParts {
		unescaped, err := url.PathUnescape(part)
		if err != nil {
			return nil, err
		}
		if !validText(unescaped) {
			return nil, errors.New("path segment is not valid text")
		}
		parts = append(parts, unescaped)
	}
	return parts, nil
}
