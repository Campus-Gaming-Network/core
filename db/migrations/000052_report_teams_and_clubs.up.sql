-- Teams and clubs can be reported, like events and users
-- (docs/01-product.md, Trust & safety).
ALTER TABLE reports DROP CONSTRAINT reports_target_type_check;
ALTER TABLE reports ADD CONSTRAINT reports_target_type_check
    CHECK (target_type IN ('event', 'user', 'team', 'club'));
