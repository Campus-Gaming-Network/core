-- Why a game import failed, as a fixed code the Admin Console can show. The
-- error column holds raw text, which can name internal addresses.
ALTER TABLE game_import_runs
    ADD COLUMN failure_reason TEXT CHECK (failure_reason IN (
        'igdb_unavailable', 'rate_limited', 'timed_out', 'shutdown',
        'abandoned', 'panicked', 'internal'
    ));
