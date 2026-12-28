-- The weekly import of popular games from IGDB.

-- A game's best position in IGDB's popularity lists, replaced by each
-- successful import. Not a column on games: games_set_updated_at would change
-- updated_at with every rank, and Admin Console edits use that value to
-- detect conflicts.
CREATE TABLE game_popularity (
    game_id UUID PRIMARY KEY REFERENCES games (id) ON DELETE CASCADE,
    rank INTEGER NOT NULL CHECK (rank > 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE game_import_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    started_at TIMESTAMPTZ NOT NULL,
    finished_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'running'
        CHECK (status IN ('running', 'succeeded', 'failed')),
    added INTEGER NOT NULL DEFAULT 0 CHECK (added >= 0),
    skipped INTEGER NOT NULL DEFAULT 0 CHECK (skipped >= 0),
    error TEXT,
    CHECK ((status = 'running') = (finished_at IS NULL)),
    CHECK ((status = 'failed') = (error IS NOT NULL))
);

CREATE INDEX game_import_runs_started_at_idx ON game_import_runs (started_at DESC);
