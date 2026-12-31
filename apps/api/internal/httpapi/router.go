// Package httpapi assembles the API's HTTP routes and handlers.
package httpapi

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/activity"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminaccess"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminaudit"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminhttp"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminidentity"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminsecurity"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminsession"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/auth"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/clubs"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/config"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/dataexport"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/emailoutbox"
	eventstore "github.com/Campus-Gaming-Network/core/apps/api/internal/events"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/games"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/igdb"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/metrics"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/notifications"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/objectstore"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/operations"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/people"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/policies"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/ratelimit"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/safety"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/schools"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/sitemap"
	teamstore "github.com/Campus-Gaming-Network/core/apps/api/internal/teams"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/users"
	"github.com/jackc/pgx/v5/pgxpool"
)

// targetRateLimitMultiplier keeps a target's quota above any one visitor's, so
// a single visitor cannot lock an account or event out, while guessing spread
// across many visitors is still capped.
const targetRateLimitMultiplier = 4

// logoReconcileInterval bounds how long an abandoned or replaced logo object
// can remain stored after its row became eligible for deletion.
const logoReconcileInterval = 15 * time.Minute

// Router holds the public API's dependencies and route table. A dependency is
// nil when the router was built without a database.
type Router struct {
	cfg     config.Config
	mux     *http.ServeMux
	db      *pgxpool.Pool
	schools schools.Repository
	follows schools.FollowRepository
	games   games.Repository
	covers  gameCovers
	// picker is nil when the IGDB credentials are not configured.
	picker            gamePicker
	customGames       customGames
	userGames         userGameLists
	popularGames      popularGames
	schoolStats       schoolStats
	organizers        eventOrganizers
	tournaments       eventTournaments
	inbox             inbox
	dataExports       dataExports
	gameSearchLimiter *ratelimit.Limiter
	events            eventstore.Repository
	teams             teamstore.Repository
	clubs             clubs.Repository
	clubOfficers      clubOfficers
	safety            safety.Repository
	users             users.Repository
	people            people.Repository
	policies          policies.Repository
	account           *auth.AccountService
	limiter           *ratelimit.Limiter
	signupLimiter     *ratelimit.Limiter
	// targetLimiter counts attempts against one email address, token, or
	// private event across every visitor.
	targetLimiter *ratelimit.Limiter
	sessionStore  *auth.SessionRepository
	catalog       *schools.CachedRepository
	sitemap       sitemap.Repository
}

// gameSearchRateLimit is how many IGDB searches one user may make a minute.
// Results are cached, so most of them never reach IGDB.
const gameSearchRateLimit = 30

type gameCovers interface {
	Cover(ctx context.Context, slug, knownETag string) (games.Cover, error)
}

// NewRouter builds the API handler. With a pool it wires the repositories and,
// when configured, the Admin API under /admin/; without one, database-backed
// routes answer 503.
func NewRouter(cfg config.Config, pools ...*pgxpool.Pool) http.Handler {
	router := &Router{
		cfg: cfg,
		mux: http.NewServeMux(),
	}
	// gameImports is nil when the IGDB credentials are not configured.
	var gameImports *games.IGDBService
	var igdbClient *igdb.Client
	if len(pools) > 0 {
		router.db = pools[0]
		schoolRepository := schools.NewPostgresRepository(router.db)
		userRepository := users.NewPostgresRepository(router.db)
		sessionRepository := auth.NewSessionRepository(router.db)
		// Reads come from the cached catalog; follows are per-user and stay on
		// Postgres. The refresh loop lives as long as the process, matching the
		// server it serves.
		catalog := schools.NewCachedRepository(schoolRepository, slog.Default())
		go catalog.Start(context.Background(), cfg.CatalogRefresh)
		router.catalog = catalog
		router.schools = catalog
		router.follows = schoolRepository
		router.schoolStats = schoolRepository
		gameRepository := games.NewPostgresRepository(router.db)
		router.games = gameRepository
		router.covers = gameRepository
		router.customGames = gameRepository
		router.userGames = gameRepository
		router.popularGames = gameRepository
		router.gameSearchLimiter = ratelimit.New(gameSearchRateLimit, time.Minute)
		if cfg.IGDBConfigured() {
			igdbClient = igdb.NewClient(igdb.Config{
				ClientID: cfg.IGDBClientID, ClientSecret: cfg.IGDBClientSecret,
				APIURL: cfg.IGDBAPIURL, TokenURL: cfg.IGDBTokenURL, ImageURL: cfg.IGDBImageURL,
			})
			gameImports = games.NewIGDBService(gameRepository, igdbClient)
			router.picker = gameImports
		}
		eventRepository := eventstore.NewPostgresRepository(router.db)
		router.events = eventRepository
		router.organizers = eventRepository
		router.tournaments = eventRepository
		router.inbox = notifications.NewPostgresRepository(router.db)
		router.teams = teamstore.NewPostgresRepository(router.db)
		clubRepository := clubs.NewPostgresRepository(router.db)
		router.clubs = clubRepository
		router.clubOfficers = clubRepository
		router.sitemap = sitemap.NewPostgresRepository(router.db)
		router.people = people.NewPostgresRepository(router.db)
		router.safety = safety.NewPostgresRepository(router.db)
		router.users = userRepository
		router.dataExports = dataexport.NewPostgresRepository(router.db)
		router.account = auth.NewAccountService(
			userRepository,
			schoolRepository,
			sessionRepository,
			auth.NewTokenRepository(router.db),
			cfg.SessionTTL,
			cfg.VerificationTTL,
			cfg.ResetTTL,
		)
		router.policies = policies.NewPostgresRepository(router.db)
		router.account.Policies = router.policies
		router.limiter = ratelimit.New(cfg.AuthRateLimit, cfg.AuthRateWindow)
		router.signupLimiter = ratelimit.New(cfg.SignupRateLimit, cfg.AuthRateWindow)
		router.targetLimiter = ratelimit.New(cfg.AuthRateLimit*targetRateLimitMultiplier, cfg.AuthRateWindow)
		router.sessionStore = sessionRepository
	}

	adminDependencies := adminhttp.Dependencies{}
	if router.db != nil && cfg.AdminEnabled {
		adminSessionRepository := adminsession.NewPostgresRepository(router.db)
		adminSessionService, sessionErr := adminsession.NewService(
			adminSessionRepository,
			cfg.AdminSessionIdleTTL,
			cfg.AdminSessionAbsoluteTTL,
		)
		adminTransactions, transactionErr := adminsession.NewPostgresSecurityTransactionRunner(
			router.db,
			cfg.AdminSessionIdleTTL,
			cfg.AdminSessionAbsoluteTTL,
		)
		identityValidator, identityErr := adminidentity.NewValidator(adminidentity.Config{
			Issuer: cfg.CloudflareAccessTeamDomain, Audience: cfg.CloudflareAccessAudience,
			JWKSURL: cfg.CloudflareAccessJWKSURL,
		}, nil)
		if sessionErr == nil && transactionErr == nil && identityErr == nil {
			// A dependency that is not configured must reach the system page
			// as a nil interface, not as a typed nil.
			system := &adminhttp.SystemDependencies{
				Outbox: emailoutbox.NewPostgresStore(router.db), GameImports: games.NewPostgresRepository(router.db),
			}
			if igdbClient != nil {
				system.IGDB = igdbClient
			}
			var logos adminhttp.AdminLogos
			if cfg.LogoStorageConfigured() {
				logoStore := objectstore.NewS3Store(objectstore.Config{
					Endpoint: cfg.R2Endpoint, AccountID: cfg.R2AccountID, Bucket: cfg.R2SchoolLogosBucket,
					AccessKeyID: cfg.R2AccessKeyID, SecretAccessKey: cfg.R2SecretAccessKey,
				})
				system.ObjectStorage = logoStore
				logoRepository := schools.NewLogoRepository(router.db, logoStore, cfg.R2PublicAssetOrigin, slog.Default())
				// Like the catalog refresh, reconciliation runs for the life of the process.
				go logoRepository.Start(context.Background(), logoReconcileInterval)
				logos = logoRepository
			}
			// A nil service must reach the interface as nil, not as a typed nil.
			var adminImports adminhttp.AdminIGDB
			if gameImports != nil {
				adminImports = gameImports
			}
			adminDependencies = adminhttp.Dependencies{
				Identities:   identityValidator,
				Users:        users.NewPostgresRepository(router.db),
				Grants:       adminaccess.NewPostgresRepository(router.db),
				Sessions:     adminSessionService,
				Security:     adminsecurity.NewPostgresStore(router.db),
				Transactions: adminTransactions,
				Operations:   operations.NewPostgresRepository(router.db),
				System:       system,
				Metrics:      metrics.NewPostgresRepository(router.db),
				Catalog: &adminhttp.CatalogDependencies{
					Schools: schools.NewPostgresRepository(router.db), Games: games.NewPostgresRepository(router.db),
					Users: users.NewPostgresRepository(router.db), SiteGrants: adminaccess.NewPostgresRepository(router.db),
					Cache: router.catalog, Audit: adminaudit.NewPostgresStore(router.db), Clubs: clubs.NewPostgresRepository(router.db), Logos: logos, IGDB: adminImports,
					Events: eventstore.NewPostgresRepository(router.db), Teams: teamstore.NewPostgresRepository(router.db),
					AssetOrigin: strings.TrimRight(cfg.R2PublicAssetOrigin, "/"),
				},
			}
		}
	}

	router.registerPublicRoutes()
	router.mux.Handle("/admin/", adminhttp.NewHandler(adminhttp.Config{
		Enabled: cfg.AdminEnabled, SiteOrigin: cfg.AdminSiteURL,
		ProxySecret: cfg.AdminProxySharedSecret,
		Cookies: adminsession.CookieConfig{
			Name: cfg.AdminSessionCookie, CSRFName: cfg.AdminCSRFCookie,
			Secure: cfg.AdminCookieSecure,
		},
	}, adminDependencies))

	var handler http.Handler = router.mux
	if router.sessionStore != nil {
		publicSessionHandler := auth.WithSession(
			router.sessionStore,
			auth.SessionCookieConfig{
				Name:   cfg.SessionCookie,
				Secure: cfg.CookieSecure,
				TTL:    cfg.SessionTTL,
			},
		)(activity.Middleware(activity.NewRecorder(activity.NewPostgresStore(router.db), slog.Default()))(router.mux))
		handler = http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			if strings.HasPrefix(req.URL.Path, "/admin/") {
				router.mux.ServeHTTP(w, req)
				return
			}
			publicSessionHandler.ServeHTTP(w, req)
		})
	}

	return withRequestLogging(withSecurityHeaders(withPanicRecovery(withBodyLimit(maxRequestBodyBytes, withValidURLText(handler)))))
}

// registerPublicRoutes registers every public route on the router mux. The
// admin routes are mounted separately under /admin/.
func (r *Router) registerPublicRoutes() {
	r.mux.HandleFunc("/", requireMethod(http.MethodGet, r.handleRoot))
	r.mux.HandleFunc("/health", requireMethod(http.MethodGet, r.handleHealth))
	r.mux.HandleFunc("/ready", requireMethod(http.MethodGet, r.handleReady))
	r.mux.HandleFunc("/schools", r.handleSchools)
	r.mux.HandleFunc("/schools/", r.handleSchoolPath)
	r.mux.HandleFunc("/sitemap", requireMethod(http.MethodGet, r.handleSitemap))
	r.mux.HandleFunc("/games", requireMethod(http.MethodGet, r.handleGames))
	r.mux.HandleFunc("/games/{slug}", requireMethod(http.MethodGet, r.handleGame))
	r.mux.HandleFunc("/games/{slug}/cover", requireMethod(http.MethodGet, r.handleGameCover))
	r.mux.HandleFunc("/games/igdb-search", requireMethod(http.MethodGet, r.handleGameSearch))
	r.mux.HandleFunc("/popular-games", requireMethod(http.MethodGet, r.handlePopularGames))
	r.mux.HandleFunc("/school-stats", requireMethod(http.MethodGet, r.handleSchoolStats))
	r.mux.HandleFunc("/organizer-invites/accept", requireMethod(http.MethodPost, r.handleAcceptOrganizerInvite))
	r.mux.HandleFunc("/igdb-covers/{imageID}", requireMethod(http.MethodGet, r.handleSearchResultCover))
	r.mux.HandleFunc("/internal/schools/refresh", requireMethod(http.MethodPost, r.handleRefreshCatalog))
	r.mux.HandleFunc("/internal/error-monitoring/test", requireMethod(http.MethodPost, r.handleErrorMonitoringTest))
	r.mux.HandleFunc("/events", r.handleEvents)
	r.registerEventRoutes()
	r.mux.HandleFunc("/clubs", requireMethod(http.MethodGet, r.handleClubs))
	r.mux.HandleFunc("/clubs/{slug}", requireMethod(http.MethodGet, r.handleClub))
	r.mux.HandleFunc("/clubs/{slug}/claims", requireMethod(http.MethodPost, r.handleClubClaim))
	r.mux.HandleFunc("/clubs/{slug}/report", requireMethod(http.MethodPost, r.handleReportClub))
	r.registerClubOfficerRoutes()
	r.mux.HandleFunc("/teams", r.handleTeams)
	r.mux.HandleFunc("/teams/", r.handleTeamPath)
	r.mux.HandleFunc("/support-tickets", r.handleSupportTickets)
	r.mux.HandleFunc("/auth/signup", r.handleSignup)
	r.mux.HandleFunc("/auth/login", r.handleLogin)
	r.mux.HandleFunc("/auth/logout", r.handleLogout)
	r.mux.HandleFunc("/auth/verify-email", r.handleVerifyEmail)
	r.mux.HandleFunc("/auth/resend-verification", r.handleResendVerification)
	r.mux.HandleFunc("/auth/forgot-password", r.handleForgotPassword)
	r.mux.HandleFunc("/auth/reset-password", r.handleResetPassword)
	r.mux.HandleFunc("/auth/confirm-email-change", r.handleConfirmEmailChange)
	r.mux.HandleFunc("/me/password", requireMethod(http.MethodPost, r.handleChangePassword))
	r.mux.HandleFunc("/me/email", requireMethod(http.MethodPost, r.handleChangeEmail))
	r.mux.HandleFunc("/me/home-school", requireMethod(http.MethodPost, r.handleChangeHomeSchool))
	r.mux.HandleFunc("/me/export", requireMethod(http.MethodPost, r.handleDataExport))
	r.mux.HandleFunc("/policies/current", requireMethod(http.MethodGet, r.handleCurrentPolicies))
	r.mux.HandleFunc("/me/policy-acceptances", requireMethod(http.MethodGet, r.handleMyPolicyAcceptances))
	r.mux.HandleFunc("/me/events", r.handleMyEvents)
	r.mux.HandleFunc("/me/created-events", requireMethod(http.MethodGet, r.handleCreatedEvents))
	r.mux.HandleFunc("/me/past-events", requireMethod(http.MethodGet, r.handlePastEvents))
	r.mux.HandleFunc("/me/schools", r.handleMySchools)
	r.mux.HandleFunc("/me/teams", r.handleMyTeams)
	r.mux.HandleFunc("/me/games", r.handleMyGames)
	r.mux.HandleFunc("/me/notifications", requireMethod(http.MethodGet, r.handleNotifications))
	r.mux.HandleFunc("/me/notifications/unread-count", requireMethod(http.MethodGet, r.handleUnreadNotificationCount))
	r.mux.HandleFunc("/me/notifications/read-all", requireMethod(http.MethodPost, r.handleReadAllNotifications))
	r.mux.HandleFunc("/me/notifications/{notificationID}/read", requireMethod(http.MethodPost, r.handleReadNotification))
	r.mux.HandleFunc("/me/games/{gameID}", requireMethod(http.MethodDelete, r.handleRemoveMyGame))
	r.mux.HandleFunc("/me/games/{gameID}/position", requireMethod(http.MethodPost, r.handleMoveMyGame))
	r.mux.HandleFunc("/me", r.handleMe)
	r.mux.HandleFunc("/users/", r.handleUserPath)
}

func (r *Router) handleRoot(w http.ResponseWriter, req *http.Request) {
	if req.URL.Path != "/" {
		http.NotFound(w, req)
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{
		"service": "campus-gaming-network-api",
		"status":  "ok",
	})
}

// handleHealth reports that the process is up, without checking dependencies.
func (r *Router) handleHealth(w http.ResponseWriter, req *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{
		"service": "campus-gaming-network-api",
		"status":  "ok",
	})
}

// handleReady reports whether Postgres is reachable, pinging the pool when
// there is one and dialing the configured address otherwise.
func (r *Router) handleReady(w http.ResponseWriter, req *http.Request) {
	if r.db != nil {
		ctx, cancel := context.WithTimeout(req.Context(), r.cfg.DBConnectTimeout)
		defer cancel()
		if err := r.db.Ping(ctx); err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{
				"service": "campus-gaming-network-api",
				"status":  "not_ready",
				"reason":  "postgres_unreachable",
			})
			return
		}

		writeJSON(w, http.StatusOK, map[string]string{
			"service": "campus-gaming-network-api",
			"status":  "ready",
		})
		return
	}

	address := net.JoinHostPort(r.cfg.DBHost, r.cfg.DBPort)
	dialer := net.Dialer{Timeout: r.cfg.DBConnectTimeout}

	conn, err := dialer.DialContext(req.Context(), "tcp", address)
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"service": "campus-gaming-network-api",
			"status":  "not_ready",
			"reason":  "postgres_unreachable",
		})
		return
	}
	defer conn.Close()

	writeJSON(w, http.StatusOK, map[string]string{
		"service": "campus-gaming-network-api",
		"status":  "ready",
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)

	if err := json.NewEncoder(w).Encode(payload); err != nil {
		slog.Error("write json response", "error", err)
	}
}

// handleErrorMonitoringTest panics on purpose so an operator can confirm that
// a deployment's failures reach the error monitoring project.
//
// Guarded like handleRefreshCatalog: the endpoint stays disabled unless
// API_MAINTENANCE_TOKEN is set.
func (r *Router) handleErrorMonitoringTest(w http.ResponseWriter, req *http.Request) {
	if r.cfg.MaintenanceToken == "" {
		http.NotFound(w, req)
		return
	}

	if !r.maintenanceTokenValid(req) {
		writeError(w, http.StatusUnauthorized, "authentication_required")
		return
	}

	panic("error monitoring test")
}

// catalogCacheControl marks the school and game catalogs as publicly cacheable.
//
// Both change on the order of once or twice a year and carry no viewer-specific
// fields, so every layer in front of the API — the BFF data cache, Cloudflare,
// and the browser — can hold them. stale-while-revalidate means a refresh never
// makes a user wait on a revalidation.
const catalogCacheControl = "public, max-age=300, stale-while-revalidate=86400"

// setPublicCatalogCache must only be used on responses that do not vary by
// viewer. Anything reading the session, such as followed schools, must stay
// uncached.
func setPublicCatalogCache(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", catalogCacheControl)
}

func pathSlug(w http.ResponseWriter, segment, code string) (string, bool) {
	slug, err := url.PathUnescape(segment)
	if err != nil || !validText(slug) {
		writeError(w, http.StatusBadRequest, code)
		return "", false
	}
	return slug, true
}

// maintenanceTokenValid reports whether the request carries the configured
// maintenance token as a bearer token, comparing in constant time.
func (r *Router) maintenanceTokenValid(req *http.Request) bool {
	provided := strings.TrimPrefix(req.Header.Get("Authorization"), "Bearer ")
	return subtle.ConstantTimeCompare([]byte(provided), []byte(r.cfg.MaintenanceToken)) == 1
}

func requireMethod(method string, handler http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		if req.Method != method {
			w.Header().Set("Allow", method)
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{
				"error": "method_not_allowed",
			})
			return
		}

		handler(w, req)
	}
}

func methodNotAllowed(w http.ResponseWriter, methods string) {
	w.Header().Set("Allow", methods)
	writeError(w, http.StatusMethodNotAllowed, "method_not_allowed")
}

func writeError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

// idempotencyKey reads the required Idempotency-Key header of a create request.
// A repeated key returns the record the first request created instead of
// inserting another. It writes a 400 response when the key is missing or is
// not a UUID.
func idempotencyKey(w http.ResponseWriter, req *http.Request) (string, bool) {
	key := strings.TrimSpace(req.Header.Get("Idempotency-Key"))
	if !looksLikeUUID(key) {
		writeError(w, http.StatusBadRequest, "invalid_idempotency_key")
		return "", false
	}
	return key, true
}

// looksLikeUUID reports whether value has the 8-4-4-4-12 hexadecimal layout of a
// UUID. It does not check the version or variant.
func looksLikeUUID(value string) bool {
	if len(value) != 36 {
		return false
	}
	for index, character := range value {
		if index == 8 || index == 13 || index == 18 || index == 23 {
			if character != '-' {
				return false
			}
			continue
		}
		if !((character >= '0' && character <= '9') || (character >= 'a' && character <= 'f') || (character >= 'A' && character <= 'F')) {
			return false
		}
	}
	return true
}
