package schools

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode"

	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"
)

// DefaultRefreshInterval is how often the cached catalog reloads when no
// explicit interval is configured.
const DefaultRefreshInterval = 24 * time.Hour

// CachedRepository serves the school catalog from memory.
//
// The catalog is effectively static — 6,243 rows expected to grow by one or two
// a year — and the whole thing is about 1.4 MB, so keeping it in the process
// removes a Postgres round trip from every browse, search, and detail read. On
// Railway that round trip crosses a service boundary, so it costs more in
// production than it does locally.
//
// Reads never touch the database. The snapshot is replaced wholesale on
// refresh, so readers always see an internally consistent catalog.
type CachedRepository struct {
	source Repository
	logger *slog.Logger

	mu        sync.RWMutex
	refreshMu sync.Mutex
	snapshot  *snapshot

	// popular holds recent popularity rankings. Unlike the catalog, activity
	// changes constantly and the home page asks for it on every visit, so the
	// ranking is reused for a few minutes instead of counted per request.
	popularMu sync.Mutex
	popular   map[int]popularEntry
	now       func() time.Time
}

// PopularRepository is a school source that can rank schools by activity.
type PopularRepository interface {
	ListPopular(ctx context.Context, limit int) ([]School, error)
}

// CountRepository counts the schools List matches, ignoring its limit and
// offset.
type CountRepository interface {
	Count(ctx context.Context, params ListParams) (int, error)
}

// PopularTTL is how long a popularity ranking is reused.
const PopularTTL = 5 * time.Minute

type popularEntry struct {
	schools  []School
	loadedAt time.Time
}

type snapshot struct {
	ordered  []School
	folded   []foldedSchool
	byID     map[string]School
	bySlug   map[string]School
	loadedAt time.Time
}

// NewCachedRepository wraps source. The cache starts empty; call Refresh before
// serving, or let Start do the first load.
func NewCachedRepository(source Repository, logger *slog.Logger) *CachedRepository {
	if logger == nil {
		logger = slog.Default()
	}
	return &CachedRepository{source: source, logger: logger, now: time.Now}
}

// Refresh reloads the catalog and atomically swaps it in. On failure the
// previous snapshot is left in place, so a database blip degrades to stale data
// rather than an empty catalog.
func (c *CachedRepository) Refresh(ctx context.Context) error {
	c.refreshMu.Lock()
	defer c.refreshMu.Unlock()
	// Page through the source rather than assuming a single unbounded read,
	// since List caps the limit it will honor.
	const page = 100

	var all []School
	for offset := 0; ; offset += page {
		batch, err := c.source.List(ctx, ListParams{Limit: page, Offset: offset})
		if err != nil {
			return fmt.Errorf("refresh school catalog: %w", err)
		}
		all = append(all, batch...)
		if len(batch) < page {
			break
		}
	}

	next := &snapshot{
		ordered:  all,
		folded:   make([]foldedSchool, len(all)),
		byID:     make(map[string]School, len(all)),
		bySlug:   make(map[string]School, len(all)),
		loadedAt: time.Now(),
	}
	for i, school := range all {
		next.folded[i] = foldedSchool{name: foldSearch(school.Name), alias: foldSearch(school.Alias)}
		next.byID[school.ID] = school
		next.bySlug[school.Slug] = school
	}

	c.mu.Lock()
	c.snapshot = next
	c.mu.Unlock()

	c.logger.Info("school catalog cached", "schools", len(all))
	return nil
}

// Invalidate discards a committed catalog's obsolete snapshot. Waiting for an
// in-flight refresh prevents an older load from republishing stale data. Reads
// fall back to PostgreSQL until the next successful refresh.
func (c *CachedRepository) Invalidate() {
	c.refreshMu.Lock()
	defer c.refreshMu.Unlock()
	c.mu.Lock()
	c.snapshot = nil
	c.mu.Unlock()
	c.popularMu.Lock()
	c.popular = nil
	c.popularMu.Unlock()
}

// Start performs the first load and then refreshes on every tick until ctx is
// cancelled. It blocks, so callers should run it in its own goroutine.
func (c *CachedRepository) Start(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = DefaultRefreshInterval
	}

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		if err := c.Refresh(ctx); err != nil {
			c.logger.Error("school catalog refresh failed", "error", err)
		}

		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// Loaded reports whether a catalog snapshot is currently being served.
func (c *CachedRepository) Loaded() bool {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.snapshot != nil
}

func (c *CachedRepository) current() *snapshot {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.snapshot
}

// List filters, sorts, and pages the cached catalog. The result matches what the
// SQL query returns: a case- and accent-insensitive substring match on name or
// alias, an exact state match, and List's ranking for a query, each rank in
// name, city, id order.
func (c *CachedRepository) List(ctx context.Context, params ListParams) ([]School, error) {
	current := c.current()
	if current == nil {
		return c.source.List(ctx, params)
	}
	params = NormalizeListParams(params)

	query := foldSearch(params.Query)
	if query == "" {
		return current.page(params, query), nil
	}

	type ranked struct {
		school School
		rank   int
	}
	var matches []ranked
	for i, school := range current.ordered {
		if current.matches(i, params.State, query) {
			rank := current.folded[i].rank(query) * 2
			if !school.IsMainCampus {
				rank++
			}
			matches = append(matches, ranked{school: school, rank: rank})
		}
	}
	slices.SortStableFunc(matches, func(a, b ranked) int { return cmp.Compare(a.rank, b.rank) })

	start := min(params.Offset, len(matches))
	end := min(start+params.Limit, len(matches))
	result := make([]School, 0, end-start)
	for _, match := range matches[start:end] {
		result = append(result, match.school)
	}
	return result, nil
}

func (s *snapshot) page(params ListParams, query string) []School {
	matches := make([]School, 0, params.Limit)
	skipped := 0
	for i, school := range s.ordered {
		if !s.matches(i, params.State, query) {
			continue
		}
		if skipped < params.Offset {
			skipped++
			continue
		}
		matches = append(matches, school)
		if len(matches) == params.Limit {
			break
		}
	}
	return matches
}

// Count counts the cached schools List matches. Before the first load it
// asks the source, or answers ErrCountUnavailable when the source cannot
// count.
func (c *CachedRepository) Count(ctx context.Context, params ListParams) (int, error) {
	current := c.current()
	if current == nil {
		counter, ok := c.source.(CountRepository)
		if !ok {
			return 0, ErrCountUnavailable
		}
		return counter.Count(ctx, params)
	}
	params = NormalizeListParams(params)
	query := foldSearch(params.Query)
	count := 0
	for i := range current.ordered {
		if current.matches(i, params.State, query) {
			count++
		}
	}
	return count, nil
}

// ErrCountUnavailable reports a catalog that cannot be counted yet.
var ErrCountUnavailable = errors.New("school count unavailable")

func (s *snapshot) matches(index int, state string, foldedQuery string) bool {
	if state != "" && s.ordered[index].State != state {
		return false
	}
	return foldedQuery == "" || s.folded[index].matches(foldedQuery)
}

type foldedSchool struct{ name, alias string }

func (f foldedSchool) matches(foldedQuery string) bool {
	return strings.Contains(f.name, foldedQuery) || strings.Contains(f.alias, foldedQuery)
}

// rank orders a match the way List's SQL does: 0 when the name starts with
// the query, 1 when the alias does, 2 when a word in either does, else 3.
func (f foldedSchool) rank(foldedQuery string) int {
	switch {
	case strings.HasPrefix(f.name, foldedQuery):
		return 0
	case strings.HasPrefix(f.alias, foldedQuery):
		return 1
	case strings.Contains(wordSpaced.Replace(" "+f.name+" "+f.alias), " "+foldedQuery):
		return 2
	default:
		return 3
	}
}

var wordSpaced = strings.NewReplacer("-", " ", ",", " ", "/", " ", "(", " ", ")", " ")

// foldSearch lower-cases text and strips combining marks so "Universite de
// Montreal" matches "Université de Montréal". Only the cached catalog folds;
// the SQL fallback used before the first load still matches accents exactly.
func foldSearch(text string) string {
	folder := transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC)
	folded, _, err := transform.String(folder, text)
	if err != nil {
		folded = text
	}
	return strings.ToLower(folded)
}

// GetByID returns the cached school with the given ID.
func (c *CachedRepository) GetByID(ctx context.Context, id string) (School, error) {
	current := c.current()
	if current == nil {
		return c.source.GetByID(ctx, id)
	}
	school, ok := current.byID[id]
	if !ok {
		return School{}, ErrSchoolNotFound
	}
	return school, nil
}

// GetBySlug returns the cached school with the given slug.
func (c *CachedRepository) GetBySlug(ctx context.Context, slug string) (School, error) {
	current := c.current()
	if current == nil {
		return c.source.GetBySlug(ctx, slug)
	}
	school, ok := current.bySlug[strings.TrimSpace(slug)]
	if !ok {
		return School{}, ErrSchoolNotFound
	}
	return school, nil
}

// ExistsActive reports whether the cached catalog holds the school. The catalog
// contains only active schools.
func (c *CachedRepository) ExistsActive(ctx context.Context, id string) (bool, error) {
	current := c.current()
	if current == nil {
		return c.source.ExistsActive(ctx, id)
	}
	_, ok := current.byID[id]
	return ok, nil
}

// ListPopular returns the most active schools, reusing a recent ranking for
// PopularTTL. If recounting fails, a ranking from before the failure is served
// rather than an error; with none to serve, the failure is returned.
func (c *CachedRepository) ListPopular(ctx context.Context, limit int) ([]School, error) {
	source, ok := c.source.(PopularRepository)
	if !ok {
		return nil, fmt.Errorf("school source cannot rank schools")
	}

	c.popularMu.Lock()
	defer c.popularMu.Unlock()
	entry, cached := c.popular[limit]
	if cached && c.now().Sub(entry.loadedAt) < PopularTTL {
		return entry.schools, nil
	}

	ranked, err := source.ListPopular(ctx, limit)
	if err != nil {
		if cached {
			c.logger.Error("popular schools refresh failed; serving the previous ranking", "error", err)
			return entry.schools, nil
		}
		return nil, err
	}
	if c.popular == nil {
		c.popular = make(map[int]popularEntry)
	}
	c.popular[limit] = popularEntry{schools: ranked, loadedAt: c.now()}
	return ranked, nil
}
