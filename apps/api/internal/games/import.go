package games

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
	"slices"
	"strings"
	"time"

	"github.com/Campus-Gaming-Network/core/apps/api/internal/adminmutation"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/apperror"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/errormonitor"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/igdb"
	"github.com/Campus-Gaming-Network/core/apps/api/internal/safety"
	"github.com/jackc/pgx/v5"
)

// DefaultImportCheckInterval is how often an Importer checks whether a run is
// due. Runs themselves are a week apart.
const DefaultImportCheckInterval = time.Hour

const (
	importEvery      = 7 * 24 * time.Hour
	importRetryAfter = 6 * time.Hour
	// A run older than this was cut off without recording how it ended. It is
	// longer than importTimeout, so a live run is never taken over.
	importAbandonedAfter = 2 * time.Hour
	importTimeout        = time.Hour

	popularGamesPerList = 250
	fightingGames       = 50

	// IGDB allows four requests a second for the whole application. Two a
	// second leaves the rest for people searching.
	importRequestDelay = 500 * time.Millisecond

	// One broken image should not stop a run, but several in a row mean IGDB's
	// image server is down, and the games would all be stored without covers.
	maximumCoverFailures = 3

	// This stable key spells "CGN_GAME" in ASCII.
	importClaimLockID int64 = 0x43474e5f47414d45

	importTask = "game_import"
)

var errImportPanicked = errors.New("game import panicked")

var popularityLists = []int{
	igdb.PopularityTwitchHours,
	igdb.PopularitySteamPeakPlayers,
	igdb.PopularityPlaying,
	igdb.PopularityPlayed,
}

var importedGameTypes = []igdb.GameType{
	igdb.TypeMainGame, igdb.TypeStandaloneExpansion, igdb.TypeRemake,
	igdb.TypeRemaster, igdb.TypeExpandedGame,
}

var importedGameModes = []string{
	"multiplayer", "co-operative", "massively-multiplayer-online-mmo", "battle-royale",
}

// SkipReason says why an import leaves a game out. It is empty for a game the
// import adds.
type SkipReason string

// The reasons an import leaves a game out.
const (
	SkipInCatalog     SkipReason = "already in the catalog"
	SkipDeleted       SkipReason = "deleted by an admin"
	SkipNotAGame      SkipReason = "not a game of its own"
	SkipSinglePlayer  SkipReason = "no multiplayer mode"
	SkipUnusableName  SkipReason = "unusable name"
	SkipBlockedName   SkipReason = "name has blocked language"
	SkipNotListed     SkipReason = "not available from IGDB"
	SkipCoverFailed   SkipReason = "cover could not be downloaded"
	SkipAddedMeantime SkipReason = "added during the run"
)

// ImportFailure says why a run failed. Unlike the recorded error, it is safe to
// show outside the logs.
type ImportFailure string

// The reasons a run fails.
const (
	FailureIGDBUnavailable ImportFailure = "igdb_unavailable"
	FailureRateLimited     ImportFailure = "rate_limited"
	FailureTimedOut        ImportFailure = "timed_out"
	FailureShutdown        ImportFailure = "shutdown"
	FailureAbandoned       ImportFailure = "abandoned"
	FailurePanicked        ImportFailure = "panicked"
	FailureInternal        ImportFailure = "internal"
)

// ImportRun is one recorded import.
type ImportRun struct {
	StartedAt     time.Time      `json:"started_at"`
	FinishedAt    *time.Time     `json:"finished_at"`
	Status        string         `json:"status"`
	Added         int            `json:"added"`
	Skipped       int            `json:"skipped"`
	FailureReason *ImportFailure `json:"failure_reason"`
}

// ImportCandidate is a game from IGDB's lists. Rank is its best position in
// any of them, from 1.
type ImportCandidate struct {
	igdb.Game
	Rank int
	Skip SkipReason
}

// ImportResult counts what a run did.
type ImportResult struct {
	Added   int
	Skipped int
}

// Importer brings IGDB's popular multiplayer games into the catalog, so they
// can be found before anyone uses them. It only adds games: it never renames,
// hides, or deletes one, and never brings back one an admin hid or deleted.
type Importer struct {
	repository *PostgresRepository
	source     IGDBSource
	logger     *slog.Logger
	now        func() time.Time
	wait       func(context.Context, time.Duration) error
}

// NewImporter returns an importer that reads IGDB through source and stores
// games in repository.
func NewImporter(repository *PostgresRepository, source IGDBSource, logger *slog.Logger) *Importer {
	return &Importer{repository: repository, source: source, logger: logger, now: time.Now, wait: wait}
}

func wait(ctx context.Context, delay time.Duration) error {
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

// Start runs an import when one is due, then checks again on every tick until
// ctx is cancelled. It blocks, so callers should run it in its own goroutine.
func (i *Importer) Start(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		i.runAndReport(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (i *Importer) runAndReport(ctx context.Context) {
	result, ran, err := i.Run(ctx)
	switch {
	case err != nil:
		i.logger.Error("game import failed", "error", err, "added", result.Added, "skipped", result.Skipped)
		// A deploy that stops a run is not a fault, and run has already
		// reported a panic with its stack.
		if ctx.Err() == nil && !errors.Is(err, errImportPanicked) {
			errormonitor.CaptureTaskError(importTask, err)
		}
	case ran:
		i.logger.Info("game import finished", "added", result.Added, "skipped", result.Skipped)
	}
}

// Run imports the popular games the catalog does not hold. It reports false,
// and does nothing, when no run is due or another API instance is running one.
// A run that fails keeps the games it added, and the next one continues.
func (i *Importer) Run(ctx context.Context) (ImportResult, bool, error) {
	runID, err := i.claim(ctx)
	if err != nil || runID == "" {
		return ImportResult{}, false, err
	}
	runContext, cancel := context.WithTimeout(ctx, importTimeout)
	defer cancel()
	result, runErr := i.run(runContext)

	// A shutdown cancels ctx, and the run must still be recorded as failed.
	finishContext, cancelFinish := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancelFinish()
	return result, true, errors.Join(runErr, i.finish(finishContext, runID, result, runErr, importFailure(ctx, runContext, runErr)))
}

// importFailure reads the contexts before the error, because the IGDB client
// reports a request they cancelled as IGDB being unavailable.
func importFailure(ctx, runContext context.Context, err error) *ImportFailure {
	var reason ImportFailure
	switch {
	case err == nil:
		return nil
	case errors.Is(err, errImportPanicked):
		reason = FailurePanicked
	case ctx.Err() != nil:
		reason = FailureShutdown
	case runContext.Err() != nil:
		reason = FailureTimedOut
	case errors.Is(err, igdb.ErrRateLimited):
		reason = FailureRateLimited
	case errors.Is(err, igdb.ErrUnavailable):
		reason = FailureIGDBUnavailable
	default:
		reason = FailureInternal
	}
	return &reason
}

// claim records a new run and returns its ID, or an empty ID when none is due.
// The lock makes two instances take turns, and the recorded run then keeps the
// second from starting, so no connection is held while the run lasts.
func (i *Importer) claim(ctx context.Context) (string, error) {
	tx, err := i.repository.pool.Begin(ctx)
	if err != nil {
		return "", fmt.Errorf("claim game import: %w", err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, importClaimLockID); err != nil {
		return "", fmt.Errorf("lock game import: %w", err)
	}
	now := i.now()
	var id string
	err = tx.QueryRow(ctx, `
		INSERT INTO game_import_runs (started_at)
		SELECT $1::timestamptz
		WHERE NOT EXISTS (
			SELECT 1 FROM game_import_runs
			WHERE (status = 'succeeded' AND started_at > $2)
			   OR (status = 'failed' AND finished_at > $3)
			   OR (status = 'running' AND started_at > $4)
		)
		RETURNING id::text
	`, now, now.Add(-importEvery), now.Add(-importRetryAfter), now.Add(-importAbandonedAfter)).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("record game import: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		UPDATE game_import_runs SET status = 'failed', finished_at = $2, error = 'stopped without finishing', failure_reason = $3
		WHERE status = 'running' AND id <> $1::uuid
	`, id, now, FailureAbandoned); err != nil {
		return "", fmt.Errorf("close abandoned game imports: %w", err)
	}
	return id, tx.Commit(ctx)
}

func (i *Importer) finish(ctx context.Context, runID string, result ImportResult, runErr error, reason *ImportFailure) error {
	status, message := "succeeded", (*string)(nil)
	if runErr != nil {
		text := runErr.Error()
		status, message = "failed", &text
	}
	if _, err := i.repository.pool.Exec(ctx, `
		UPDATE game_import_runs SET status = $2, finished_at = $3, added = $4, skipped = $5, error = $6, failure_reason = $7
		WHERE id = $1::uuid
	`, runID, status, i.now(), result.Added, result.Skipped, message, reason); err != nil {
		return fmt.Errorf("record game import result: %w", err)
	}
	return nil
}

func (i *Importer) run(ctx context.Context) (result ImportResult, err error) {
	// The import shares a process with the API, which an unrecovered panic
	// would take down.
	defer func() {
		if recovered := recover(); recovered != nil {
			i.logger.Error("game import panicked", "panic", fmt.Sprint(recovered), "stack", string(debug.Stack()))
			errormonitor.CaptureTaskPanic(importTask, recovered)
			err = fmt.Errorf("%w: %v", errImportPanicked, recovered)
		}
	}()
	candidates, err := i.Plan(ctx)
	if err != nil {
		return result, err
	}
	coverFailures := 0
	for _, candidate := range candidates {
		skip := candidate.Skip
		if skip == "" {
			skip, err = i.add(ctx, candidate.Game)
			if skip == SkipCoverFailed && err != nil {
				coverFailures++
				i.logger.Warn("game import skipped a game", "igdb_id", candidate.ID, "reason", skip, "error", err)
				if coverFailures < maximumCoverFailures && ctx.Err() == nil {
					err = nil
				}
			} else {
				coverFailures = 0
			}
			if err != nil {
				return result, err
			}
		}
		if skip == "" {
			result.Added++
		} else {
			result.Skipped++
		}
	}
	return result, i.saveRanks(ctx, candidates)
}

// add stores one game. It returns a reason and no error when the game was
// left out and the run can go on.
func (i *Importer) add(ctx context.Context, game igdb.Game) (SkipReason, error) {
	var cover *igdb.Cover
	if game.CoverImageID != "" {
		downloaded, err := i.source.Cover(ctx, game.CoverImageID)
		switch {
		case err == nil:
			cover = &downloaded
		case errors.Is(err, igdb.ErrNotFound), errors.Is(err, igdb.ErrCoverTooLarge), errors.Is(err, igdb.ErrCoverUnsupported):
		default:
			return SkipCoverFailed, fmt.Errorf("download cover of IGDB game %d: %w", game.ID, err)
		}
	}
	_, err := i.repository.storeFromIGDB(ctx, game, cover)
	// Someone can pick the same game while the run is under way.
	if _, code, ok := apperror.Details(err); ok && code == "admin_record_already_exists" {
		return SkipAddedMeantime, nil
	}
	if err != nil {
		return "", fmt.Errorf("import IGDB game %d: %w", game.ID, err)
	}
	return "", nil
}

// Plan reads IGDB's lists and returns every game in them, best rank first,
// with the reason each one that would not be imported is left out. It stores
// nothing.
func (i *Importer) Plan(ctx context.Context) ([]ImportCandidate, error) {
	candidates, err := i.ranked(ctx)
	if err != nil {
		return nil, err
	}
	details := make(map[int64]igdb.GameDetails, len(candidates))
	for page := range slices.Chunk(candidates, igdb.MaximumPageSize) {
		if err := i.wait(ctx, importRequestDelay); err != nil {
			return nil, err
		}
		ids := make([]int64, 0, len(page))
		for _, candidate := range page {
			ids = append(ids, candidate.ID)
		}
		games, err := i.source.GamesByID(ctx, ids)
		if err != nil {
			return nil, fmt.Errorf("read popular games: %w", err)
		}
		for _, game := range games {
			details[game.ID] = game
		}
	}
	held, deletedSlugs, err := i.repository.importExclusions(ctx)
	if err != nil {
		return nil, err
	}
	for index := range candidates {
		candidate := &candidates[index]
		game, listed := details[candidate.ID]
		if listed {
			candidate.Game = game.Game
		}
		switch {
		case held[candidate.ID]:
			candidate.Skip = SkipInCatalog
		case !listed:
			candidate.Skip = SkipNotListed
		case !slices.Contains(importedGameTypes, game.Type):
			candidate.Skip = SkipNotAGame
		case !slices.ContainsFunc(game.Modes, func(mode string) bool { return slices.Contains(importedGameModes, mode) }):
			candidate.Skip = SkipSinglePlayer
		case !adminmutation.Text(strings.TrimSpace(game.Name), 200, true):
			candidate.Skip = SkipUnusableName
		// Typed names are held to the same rule.
		case safety.ContainsBlockedLanguage(game.Name):
			candidate.Skip = SkipBlockedName
		case deletedSlugs[baseSlug(game.Game)]:
			candidate.Skip = SkipDeleted
		}
	}
	return candidates, nil
}

// ranked returns the games in IGDB's lists by their best position in any.
func (i *Importer) ranked(ctx context.Context) ([]ImportCandidate, error) {
	var lists [][]int64
	for _, popularityType := range popularityLists {
		ids, err := i.source.PopularGameIDs(ctx, popularityType, popularGamesPerList)
		if err != nil {
			return nil, fmt.Errorf("read popularity list %d: %w", popularityType, err)
		}
		// IGDB can retire a list. The others still give a useful import.
		if len(ids) == 0 {
			i.logger.Warn("IGDB popularity list is empty", "popularity_type", popularityType)
		}
		lists = append(lists, ids)
		if err := i.wait(ctx, importRequestDelay); err != nil {
			return nil, err
		}
	}
	// Popularity lists hold few fighting games, which members look for.
	fighting, err := i.source.MostRatedGameIDs(ctx, "fighting", fightingGames)
	if err != nil {
		return nil, fmt.Errorf("read fighting games: %w", err)
	}
	lists = append(lists, fighting)

	best := map[int64]int{}
	var order []int64
	for _, ids := range lists {
		for position, id := range ids {
			rank, seen := best[id]
			if !seen {
				order = append(order, id)
			}
			if !seen || position+1 < rank {
				best[id] = position + 1
			}
		}
	}
	if len(order) == 0 {
		return nil, fmt.Errorf("%w: every game list is empty", igdb.ErrUnavailable)
	}
	candidates := make([]ImportCandidate, 0, len(order))
	for _, id := range order {
		candidates = append(candidates, ImportCandidate{Game: igdb.Game{ID: id}, Rank: best[id]})
	}
	slices.SortStableFunc(candidates, func(a, b ImportCandidate) int { return cmp.Compare(a.Rank, b.Rank) })
	return candidates, nil
}

// importExclusions returns the IGDB IDs the catalog holds, hidden and deleted
// games included, and the slugs of deleted games with no IGDB link. Importing
// a game under such a slug would bring back what an admin deleted.
func (r *PostgresRepository) importExclusions(ctx context.Context) (map[int64]bool, map[string]bool, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT COALESCE(igdb_id, 0), slug FROM games
		WHERE igdb_id IS NOT NULL OR deleted_at IS NOT NULL
	`)
	if err != nil {
		return nil, nil, fmt.Errorf("read catalog for import: %w", err)
	}
	held, deletedSlugs := map[int64]bool{}, map[string]bool{}
	var igdbID int64
	var slug string
	if _, err := pgx.ForEachRow(rows, []any{&igdbID, &slug}, func() error {
		if igdbID != 0 {
			held[igdbID] = true
		} else {
			deletedSlugs[slug] = true
		}
		return nil
	}); err != nil {
		return nil, nil, fmt.Errorf("read catalog for import: %w", err)
	}
	return held, deletedSlugs, nil
}

// saveRanks replaces the stored ranks with this run's.
func (i *Importer) saveRanks(ctx context.Context, candidates []ImportCandidate) error {
	ids := make([]int64, 0, len(candidates))
	ranks := make([]int32, 0, len(candidates))
	for _, candidate := range candidates {
		ids = append(ids, candidate.ID)
		ranks = append(ranks, int32(candidate.Rank))
	}
	tx, err := i.repository.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("save game popularity: %w", err)
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `DELETE FROM game_popularity`); err != nil {
		return fmt.Errorf("clear game popularity: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO game_popularity (game_id, rank)
		SELECT games.id, ranked.rank
		FROM unnest($1::bigint[], $2::int[]) AS ranked (igdb_id, rank)
		JOIN games ON games.igdb_id = ranked.igdb_id
	`, ids, ranks); err != nil {
		return fmt.Errorf("save game popularity: %w", err)
	}
	return tx.Commit(ctx)
}

// ImportRuns returns the most recent imports, newest first.
func (r *PostgresRepository) ImportRuns(ctx context.Context, limit int) ([]ImportRun, error) {
	// A run that failed before reasons were recorded has only its error text.
	rows, err := r.pool.Query(ctx, `
		SELECT started_at, finished_at, status, added, skipped,
			CASE WHEN status = 'failed' THEN COALESCE(failure_reason, 'internal') END
		FROM game_import_runs
		ORDER BY started_at DESC
		LIMIT $1
	`, limit)
	if err != nil {
		return nil, fmt.Errorf("list game imports: %w", err)
	}
	runs, err := pgx.CollectRows(rows, pgx.RowToStructByPos[ImportRun])
	if err != nil {
		return nil, fmt.Errorf("list game imports: %w", err)
	}
	return runs, nil
}
