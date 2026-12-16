-- A person may change their home school once every 30 days
-- (docs/01-product.md, Profiles). NULL until the first change, so a school
-- picked wrongly at signup can be fixed at once.
ALTER TABLE users ADD COLUMN home_school_changed_at TIMESTAMPTZ;
