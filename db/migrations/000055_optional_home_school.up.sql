-- People who are not at a school can sign up without one
-- (docs/01-product.md, Schools). NULL means they have not chosen a school.
ALTER TABLE users ALTER COLUMN home_school_id DROP NOT NULL;
