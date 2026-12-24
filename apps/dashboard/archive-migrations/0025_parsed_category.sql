-- Each parsed category's parsing switch, and its disclosures picked by
-- category (ticket apinrdw/kumora#1104, spec #1099).
-- Decision: each parsed category has a parse run of its own
-- (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)

-- A category's versions of a range of days (IS_REGISTER_REPORT in
-- src/server/disclosures/disclosure-index.ts), as a parse run plans.
CREATE INDEX disclosure_version_category_day ON disclosure_version (category, day)
WHERE language = 'id';

-- The register reports by title, which their category now picks.
DROP INDEX disclosure_version_register_report;

-- Whether an admin turned parsing on for a parsed category: a row only once
-- one set it. Without one, the category starts as PARSED_CATEGORIES in
-- src/server/disclosures/parsed-categories.ts says, so a category whose
-- parser ships later needs no migration.
CREATE TABLE parsed_category (
  category TEXT PRIMARY KEY,
  parsing INTEGER NOT NULL CHECK (parsing IN (0, 1)),
  -- An ISO instant.
  set_at TEXT NOT NULL
) WITHOUT ROWID;
