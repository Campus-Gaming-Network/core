-- A site admin can hide an event or a team. Hiding also sets deleted_at, so
-- every query that leaves out deleted rows leaves hidden ones out too, and
-- RSVPs, organizers, and members stay in place for a restore. A row whose
-- deleted_at differs from hidden_at was already cancelled or deleted when it
-- was hidden, and stays that way when it is restored.
ALTER TABLE events
    ADD COLUMN hidden_at TIMESTAMPTZ,
    ADD COLUMN hidden_category TEXT CHECK (hidden_category IN (
        'offensive', 'harassment', 'spam', 'misleading', 'unsafe', 'impersonation', 'other'
    )),
    ADD CONSTRAINT events_hidden_is_deleted CHECK (hidden_at IS NULL OR deleted_at IS NOT NULL),
    ADD CONSTRAINT events_hidden_has_category CHECK ((hidden_at IS NULL) = (hidden_category IS NULL));

ALTER TABLE teams
    ADD COLUMN hidden_at TIMESTAMPTZ,
    ADD COLUMN hidden_category TEXT CHECK (hidden_category IN (
        'offensive', 'harassment', 'spam', 'misleading', 'unsafe', 'impersonation', 'other'
    )),
    ADD CONSTRAINT teams_hidden_is_deleted CHECK (hidden_at IS NULL OR deleted_at IS NOT NULL),
    ADD CONSTRAINT teams_hidden_has_category CHECK ((hidden_at IS NULL) = (hidden_category IS NULL));

CREATE INDEX events_admin_page_idx ON events (created_at DESC, id DESC);
CREATE INDEX teams_admin_page_idx ON teams (created_at DESC, id DESC);

-- Admin commands compare updated_at as a version, so it must advance on
-- every write (see 000015).
DROP TRIGGER events_set_updated_at ON events;
DROP TRIGGER teams_set_updated_at ON teams;
CREATE TRIGGER events_set_updated_at BEFORE UPDATE ON events
    FOR EACH ROW EXECUTE FUNCTION set_admin_updated_at();
CREATE TRIGGER teams_set_updated_at BEFORE UPDATE ON teams
    FOR EACH ROW EXECUTE FUNCTION set_admin_updated_at();
