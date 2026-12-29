package games

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/dbtest"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/igdb"
	"github.com/getsentry/sentry-go"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type importRow map[string]any

// importIGDB is an in-process IGDB with the lists, games, and covers an
// import reads.
type importIGDB struct {
	popular  map[int][]int64
	fighting []int64
	games    []importRow
	// brokenCovers are image IDs the image server fails to serve.
	brokenCovers map[string]bool
}

var (
	importPopularityType = regexp.MustCompile(`where popularity_type = (\d+);`)
	importGameIDs        = regexp.MustCompile(`where id = \(([\d,]+)\);`)
)

func (fake *importIGDB) client(t *testing.T) *igdb.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("POST /token", func(w http.ResponseWriter, req *http.Request) {
		io.WriteString(w, `{"access_token":"fake-token","expires_in":3600}`)
	})
	mux.HandleFunc("POST /v4/popularity_primitives", func(w http.ResponseWriter, req *http.Request) {
		query, _ := io.ReadAll(req.Body)
		popularityType, _ := strconv.Atoi(string(importPopularityType.FindSubmatch(query)[1]))
		rows := []importRow{}
		for _, id := range fake.popular[popularityType] {
			rows = append(rows, importRow{"game_id": id})
		}
		json.NewEncoder(w).Encode(rows)
	})
	mux.HandleFunc("POST /v4/games", func(w http.ResponseWriter, req *http.Request) {
		query, _ := io.ReadAll(req.Body)
		rows := []importRow{}
		if ids := importGameIDs.FindSubmatch(query); ids != nil {
			wanted := "," + string(ids[1]) + ","
			for _, game := range fake.games {
				if strings.Contains(wanted, fmt.Sprintf(",%d,", game["id"])) {
					rows = append(rows, game)
				}
			}
		} else {
			for _, id := range fake.fighting {
				rows = append(rows, importRow{"id": id})
			}
		}
		json.NewEncoder(w).Encode(rows)
	})
	mux.HandleFunc("GET /images/t_cover_big/{file}", func(w http.ResponseWriter, req *http.Request) {
		if fake.brokenCovers[strings.TrimSuffix(req.PathValue("file"), ".jpg")] {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		w.Write([]byte{0xFF, 0xD8, 0xFF, 0xE0})
	})
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)
	return igdb.NewClient(igdb.Config{
		ClientID: "client", ClientSecret: "secret",
		APIURL: server.URL + "/v4", TokenURL: server.URL + "/token", ImageURL: server.URL + "/images",
	})
}

func importGame(id int64, name, slug string, gameType int, mode string) importRow {
	return importRow{
		"id": id, "name": name, "slug": slug, "game_type": gameType,
		"game_modes": []importRow{{"slug": mode}},
		"cover":      importRow{"image_id": fmt.Sprintf("co%d", id)},
	}
}

func newTestImporter(t *testing.T, pool *pgxpool.Pool, fake *importIGDB, now *time.Time) *Importer {
	t.Helper()
	importer := NewImporter(NewPostgresRepository(pool), fake.client(t), slog.New(slog.DiscardHandler))
	importer.now = func() time.Time { return *now }
	importer.wait = func(ctx context.Context, _ time.Duration) error { return ctx.Err() }
	return importer
}

type catalogRow struct {
	Name, Slug string
	IGDBID     int64
	Active     bool
	Deleted    bool
	HasCover   bool
	Rank       int
}

func readCatalog(t *testing.T, pool *pgxpool.Pool) []catalogRow {
	t.Helper()
	rows, err := pool.Query(t.Context(), `
		SELECT g.name, g.slug, COALESCE(g.igdb_id, 0), g.is_active, g.deleted_at IS NOT NULL,
			EXISTS (SELECT 1 FROM game_covers c WHERE c.game_id = g.id), COALESCE(p.rank, 0)
		FROM games g LEFT JOIN game_popularity p ON p.game_id = g.id
		ORDER BY g.slug
	`)
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := pgx.CollectRows(rows, pgx.RowToStructByPos[catalogRow])
	if err != nil {
		t.Fatal(err)
	}
	return catalog
}

type importRunRow struct {
	Status         string
	Added, Skipped int
	Reason         string
}

func readImportRuns(t *testing.T, pool *pgxpool.Pool) []importRunRow {
	t.Helper()
	rows, err := pool.Query(t.Context(), `SELECT status, added, skipped, COALESCE(failure_reason, '') FROM game_import_runs ORDER BY started_at`)
	if err != nil {
		t.Fatal(err)
	}
	runs, err := pgx.CollectRows(rows, pgx.RowToStructByPos[importRunRow])
	if err != nil {
		t.Fatal(err)
	}
	return runs
}

func TestImportAddsEligibleGamesOnceAndLeavesAdminDecisionsAlone(t *testing.T) {
	pool := dbtest.NewMigratedPool(t, "game_import")
	if _, err := pool.Exec(t.Context(), `
		INSERT INTO games (igdb_id, name, slug, is_active, user_submitted, deleted_at) VALUES
			(20, 'Renamed By Admin', 'renamed', TRUE, FALSE, NULL),
			(21, 'Hidden', 'hidden', FALSE, FALSE, NULL),
			(22, 'Deleted', 'deleted', TRUE, FALSE, NOW()),
			(NULL, 'Deleted Typed', 'deleted-typed', FALSE, TRUE, NOW()),
			(NULL, 'Demo Copy', 'demo-copy', TRUE, FALSE, NULL)
	`); err != nil {
		t.Fatal(err)
	}
	adult := importGame(17, "Adults Only", "adults-only", 0, "multiplayer")
	adult["themes"] = []importRow{{"slug": "erotic"}}
	fake := &importIGDB{
		popular: map[int][]int64{
			igdb.PopularityTwitchHours:      {10, 11, 12, 13, 14, 15, 16, 17, 18},
			igdb.PopularitySteamPeakPlayers: {20, 21, 22, 23, 24},
			igdb.PopularityPlaying:          {14, 12},
			igdb.PopularityPlayed:           {},
		},
		fighting: []int64{19},
		games: []importRow{
			importGame(10, "Shooter", "shooter", 0, "multiplayer"),
			importGame(11, "Shooter DLC", "shooter-dlc", 1, "multiplayer"),
			importGame(12, "Co-op Remake", "co-op-remake", 8, "co-operative"),
			importGame(13, "Alone", "alone", 0, "single-player"),
			importGame(14, "Online World", "online-world", 0, "massively-multiplayer-online-mmo"),
			importGame(15, "Royale", "royale", 0, "battle-royale"),
			importGame(16, "Shit Game", "s-game", 0, "multiplayer"),
			adult,
			importGame(19, "Street Fighter 6", "street-fighter-6", 0, "multiplayer"),
			importGame(20, "IGDB Name", "igdb-name", 0, "multiplayer"),
			importGame(21, "Hidden", "hidden", 0, "multiplayer"),
			importGame(22, "Deleted", "deleted", 0, "multiplayer"),
			importGame(23, "Deleted Typed", "deleted-typed", 0, "multiplayer"),
			importGame(24, "Demo Copy", "demo-copy", 0, "multiplayer"),
		},
	}
	now := time.Date(2026, time.December, 28, 12, 0, 0, 0, time.UTC)
	importer := newTestImporter(t, pool, fake, &now)
	want := []catalogRow{
		{Name: "Co-op Remake", Slug: "co-op-remake", IGDBID: 12, Active: true, HasCover: true, Rank: 2},
		{Name: "Deleted", Slug: "deleted", IGDBID: 22, Active: true, Deleted: true, Rank: 3},
		{Name: "Deleted Typed", Slug: "deleted-typed", Deleted: true},
		{Name: "Demo Copy", Slug: "demo-copy", IGDBID: 24, Active: true, HasCover: true, Rank: 5},
		{Name: "Hidden", Slug: "hidden", IGDBID: 21, Rank: 2},
		{Name: "Online World", Slug: "online-world", IGDBID: 14, Active: true, HasCover: true, Rank: 1},
		{Name: "Renamed By Admin", Slug: "renamed", IGDBID: 20, Active: true, Rank: 1},
		{Name: "Royale", Slug: "royale", IGDBID: 15, Active: true, HasCover: true, Rank: 6},
		{Name: "Shooter", Slug: "shooter", IGDBID: 10, Active: true, HasCover: true, Rank: 1},
		{Name: "Street Fighter 6", Slug: "street-fighter-6", IGDBID: 19, Active: true, HasCover: true, Rank: 1},
	}

	// 15 games are listed; the second run is a week later and finds the six
	// the first one added.
	for _, wantResult := range []ImportResult{{Added: 6, Skipped: 9}, {Added: 0, Skipped: 15}} {
		result, ran, err := importer.Run(t.Context())
		if err != nil || !ran || result != wantResult {
			t.Fatalf("Run() = %+v, %t, %v; want %+v", result, ran, err, wantResult)
		}
		if catalog := readCatalog(t, pool); !reflect.DeepEqual(catalog, want) {
			t.Fatalf("catalog = %+v, want %+v", catalog, want)
		}
		if result, ran, err := importer.Run(t.Context()); err != nil || ran {
			t.Fatalf("Run() before a week passed = %+v, %t, %v; want no run", result, ran, err)
		}
		now = now.Add(importEvery + time.Minute)
	}
	wantRuns := []importRunRow{{Status: "succeeded", Added: 6, Skipped: 9}, {Status: "succeeded", Skipped: 15}}
	if runs := readImportRuns(t, pool); !reflect.DeepEqual(runs, wantRuns) {
		t.Fatalf("runs = %+v, want %+v", runs, wantRuns)
	}
}

func TestImportStoppedByAnOutageKeepsItsGamesAndContinuesLater(t *testing.T) {
	pool := dbtest.NewMigratedPool(t, "game_import_outage")
	fake := &importIGDB{
		popular:      map[int][]int64{igdb.PopularityPlaying: {1, 2, 3, 4, 5, 6}},
		brokenCovers: map[string]bool{"co1": true, "co3": true, "co4": true, "co5": true},
	}
	for id := int64(1); id <= 6; id++ {
		fake.games = append(fake.games, importGame(id, fmt.Sprintf("Game %d", id), fmt.Sprintf("game-%d", id), 0, "multiplayer"))
	}
	now := time.Date(2026, time.December, 28, 12, 0, 0, 0, time.UTC)
	importer := newTestImporter(t, pool, fake, &now)

	// The first broken cover is skipped alone; three in a row stop the run.
	if result, ran, err := importer.Run(t.Context()); err == nil || !ran || result.Added != 1 {
		t.Fatalf("Run() during an outage = %+v, %t, %v; want one game added and an error", result, ran, err)
	}
	want := []catalogRow{{Name: "Game 2", Slug: "game-2", IGDBID: 2, Active: true, HasCover: true}}
	if catalog := readCatalog(t, pool); !reflect.DeepEqual(catalog, want) {
		t.Fatalf("catalog after an outage = %+v, want %+v", catalog, want)
	}
	if _, ran, err := importer.Run(t.Context()); err != nil || ran {
		t.Fatalf("Run() right after a failure ran = %t, %v; want to wait", ran, err)
	}

	fake.brokenCovers = nil
	now = now.Add(importRetryAfter + time.Minute)
	if result, ran, err := importer.Run(t.Context()); err != nil || !ran || result != (ImportResult{Added: 5, Skipped: 1}) {
		t.Fatalf("Run() after the outage = %+v, %t, %v; want the other five games", result, ran, err)
	}
	wantRuns := []importRunRow{{Status: "failed", Added: 1, Skipped: 3, Reason: "igdb_unavailable"}, {Status: "succeeded", Added: 5, Skipped: 1}}
	if runs := readImportRuns(t, pool); !reflect.DeepEqual(runs, wantRuns) {
		t.Fatalf("runs = %+v, want %+v", runs, wantRuns)
	}
}

func TestOnlyOneInstanceClaimsAnImportUntilItIsAbandoned(t *testing.T) {
	pool := dbtest.NewMigratedPool(t, "game_import_claim")
	now := time.Date(2026, time.December, 28, 12, 0, 0, 0, time.UTC)
	importer := newTestImporter(t, pool, &importIGDB{}, &now)
	type claim struct {
		id  string
		err error
	}
	claims := make(chan claim, 2)
	for range 2 {
		go func() {
			id, err := importer.claim(t.Context())
			claims <- claim{id, err}
		}()
	}
	first, second := <-claims, <-claims
	if first.err != nil || second.err != nil || (first.id == "") == (second.id == "") {
		t.Fatalf("claims = %+v and %+v, want exactly one to succeed", first, second)
	}

	now = now.Add(importAbandonedAfter + time.Minute)
	if id, err := importer.claim(t.Context()); err != nil || id == "" {
		t.Fatalf("claim after an abandoned run = %q, %v; want a new run", id, err)
	}
	want := []importRunRow{{Status: "failed", Reason: "abandoned"}, {Status: "running"}}
	if runs := readImportRuns(t, pool); !reflect.DeepEqual(runs, want) {
		t.Fatalf("runs = %+v, want %+v", runs, want)
	}
}

func TestImportStoppedByShutdownIsRecordedAsFailed(t *testing.T) {
	pool := dbtest.NewMigratedPool(t, "game_import_shutdown")
	now := time.Date(2026, time.December, 28, 12, 0, 0, 0, time.UTC)
	importer := newTestImporter(t, pool, &importIGDB{popular: map[int][]int64{igdb.PopularityPlaying: {1}}}, &now)
	ctx, cancel := context.WithCancel(t.Context())
	importer.wait = func(ctx context.Context, _ time.Duration) error {
		cancel()
		return ctx.Err()
	}
	if _, ran, err := importer.Run(ctx); err == nil || !ran {
		t.Fatalf("Run() during shutdown ran = %t, %v; want an error", ran, err)
	}
	if runs, want := readImportRuns(t, pool), []importRunRow{{Status: "failed", Reason: "shutdown"}}; !reflect.DeepEqual(runs, want) {
		t.Fatalf("runs = %+v, want %+v", runs, want)
	}
}

type panickingCovers struct{ IGDBSource }

func (source panickingCovers) Cover(ctx context.Context, imageID string) (igdb.Cover, error) {
	if imageID == "co2" {
		panic("unexpected cover")
	}
	return source.IGDBSource.Cover(ctx, imageID)
}

func TestImportThatPanicsIsRecordedAsFailedAndKeepsItsGames(t *testing.T) {
	pool := dbtest.NewMigratedPool(t, "game_import_panic")
	now := time.Date(2026, time.December, 28, 12, 0, 0, 0, time.UTC)
	importer := newTestImporter(t, pool, &importIGDB{
		popular: map[int][]int64{igdb.PopularityPlaying: {1, 2}},
		games: []importRow{
			importGame(1, "Game 1", "game-1", 0, "multiplayer"),
			importGame(2, "Game 2", "game-2", 0, "multiplayer"),
		},
	}, &now)
	importer.source = panickingCovers{importer.source}

	if result, ran, err := importer.Run(t.Context()); err == nil || !ran || result != (ImportResult{Added: 1}) {
		t.Fatalf("Run() that panics = %+v, %t, %v; want one game added and an error", result, ran, err)
	}
	want := []catalogRow{{Name: "Game 1", Slug: "game-1", IGDBID: 1, Active: true, HasCover: true}}
	if catalog := readCatalog(t, pool); !reflect.DeepEqual(catalog, want) {
		t.Fatalf("catalog = %+v, want %+v", catalog, want)
	}
	if runs, want := readImportRuns(t, pool), []importRunRow{{Status: "failed", Added: 1, Reason: "panicked"}}; !reflect.DeepEqual(runs, want) {
		t.Fatalf("runs = %+v, want %+v", runs, want)
	}
}

func TestFailedImportsAreReportedOnceAndShutdownsAreNot(t *testing.T) {
	type report struct {
		Task       string
		Error      string
		PanicStack bool
	}
	for name, test := range map[string]struct {
		broken bool
		panics bool
		stop   bool
		want   []report
	}{
		"outage":   {broken: true, want: []report{{Task: "game_import", Error: "download cover of IGDB game 3: igdb: unavailable: status 502"}}},
		"panic":    {panics: true, want: []report{{Task: "game_import", Error: "panic: unexpected cover", PanicStack: true}}},
		"shutdown": {stop: true},
		"success":  {},
	} {
		t.Run(name, func(t *testing.T) {
			transport := &sentry.MockTransport{}
			client, err := sentry.NewClient(sentry.ClientOptions{Dsn: "https://public@sentry.invalid/1", Transport: transport})
			if err != nil {
				t.Fatal(err)
			}
			sentry.CurrentHub().BindClient(client)
			t.Cleanup(func() { sentry.CurrentHub().BindClient(nil) })

			fake := &importIGDB{popular: map[int][]int64{igdb.PopularityPlaying: {1, 2, 3}}, brokenCovers: map[string]bool{}}
			for id := int64(1); id <= 3; id++ {
				fake.games = append(fake.games, importGame(id, fmt.Sprintf("Game %d", id), fmt.Sprintf("game-%d", id), 0, "multiplayer"))
				fake.brokenCovers[fmt.Sprintf("co%d", id)] = test.broken
			}
			now := time.Date(2026, time.December, 28, 12, 0, 0, 0, time.UTC)
			importer := newTestImporter(t, dbtest.NewMigratedPool(t, "game_import_report"), fake, &now)
			if test.panics {
				importer.source = panickingCovers{importer.source}
			}
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			if test.stop {
				importer.wait = func(ctx context.Context, _ time.Duration) error {
					cancel()
					return ctx.Err()
				}
			}

			importer.runAndReport(ctx)

			var reports []report
			for _, event := range transport.Events() {
				exception := event.Exception[len(event.Exception)-1]
				reports = append(reports, report{
					Task:  event.Tags["task"],
					Error: exception.Value,
					PanicStack: exception.Stacktrace != nil && slices.ContainsFunc(exception.Stacktrace.Frames, func(frame sentry.Frame) bool {
						return strings.HasSuffix(frame.Function, "panickingCovers.Cover")
					}),
				})
			}
			if !reflect.DeepEqual(reports, test.want) {
				t.Fatalf("reports = %+v, want %+v", reports, test.want)
			}
		})
	}
}

func TestImportFailureTellsCausesApart(t *testing.T) {
	expired, cancel := context.WithDeadline(t.Context(), time.Unix(0, 0))
	defer cancel()
	for name, test := range map[string]struct {
		runContext context.Context
		err        error
		want       ImportFailure
	}{
		"timeout":    {expired, fmt.Errorf("read: %w", igdb.ErrUnavailable), FailureTimedOut},
		"rate limit": {t.Context(), fmt.Errorf("read: %w", igdb.ErrRateLimited), FailureRateLimited},
		"database":   {t.Context(), errors.New("save game popularity"), FailureInternal},
	} {
		if got := importFailure(t.Context(), test.runContext, test.err); got == nil || *got != test.want {
			t.Errorf("%s: importFailure() = %v, want %s", name, got, test.want)
		}
	}
}

func TestImportRunsListsTheNewestFirst(t *testing.T) {
	pool := dbtest.NewMigratedPool(t, "game_import_runs")
	start := time.Date(2026, time.December, 1, 12, 0, 0, 0, time.UTC)
	if _, err := pool.Exec(t.Context(), `
		INSERT INTO game_import_runs (started_at, finished_at, status, added, skipped, error, failure_reason) VALUES
			($1::timestamptz, $1, 'succeeded', 9, 9, NULL, NULL),
			($1::timestamptz + INTERVAL '3 days', NULL, 'running', 0, 0, NULL, NULL),
			($1::timestamptz + INTERVAL '1 day', $1::timestamptz + INTERVAL '1 day', 'failed', 0, 0, 'old', NULL),
			($1::timestamptz + INTERVAL '2 days', $1::timestamptz + INTERVAL '2 days', 'failed', 4, 5, 'new', 'rate_limited')
	`, start); err != nil {
		t.Fatal(err)
	}
	runs, err := NewPostgresRepository(pool).ImportRuns(t.Context(), 3)
	if err != nil {
		t.Fatal(err)
	}
	for index := range runs {
		runs[index].StartedAt = runs[index].StartedAt.UTC()
		if runs[index].FinishedAt != nil {
			finished := runs[index].FinishedAt.UTC()
			runs[index].FinishedAt = &finished
		}
	}
	got, err := json.Marshal(runs)
	if err != nil {
		t.Fatal(err)
	}
	want := `[{"started_at":"2026-12-04T12:00:00Z","finished_at":null,"status":"running","added":0,"skipped":0,"failure_reason":null},` +
		`{"started_at":"2026-12-03T12:00:00Z","finished_at":"2026-12-03T12:00:00Z","status":"failed","added":4,"skipped":5,"failure_reason":"rate_limited"},` +
		`{"started_at":"2026-12-02T12:00:00Z","finished_at":"2026-12-02T12:00:00Z","status":"failed","added":0,"skipped":0,"failure_reason":"internal"}]`
	if string(got) != want {
		t.Fatalf("ImportRuns() = %s, want %s", got, want)
	}
}
