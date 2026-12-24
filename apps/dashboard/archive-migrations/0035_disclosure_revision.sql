-- A disclosure version's revisions (ticket apinrdw/kumora#1144): a later
-- listing whose title or attachment paths differ from the current
-- revision's is stored next to the earlier ones. disclosure_version stays
-- the current revision, so every reader of it reads the current one, and
-- disclosure_revision keeps each one it superseded.
-- Decision: a disclosure version keeps every revision IDX lists
-- (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)

-- 1 for the first stored; each version stored before this is.
ALTER TABLE disclosure_version ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;

-- The listing's digest (src/server/disclosures/listing.ts), and its
-- attachments' paths as a sorted JSON array: NULL until a run reads them,
-- from IDX's listing or from the stored reply.
ALTER TABLE disclosure_version ADD COLUMN digest TEXT;
ALTER TABLE disclosure_version ADD COLUMN paths TEXT;

-- A revision a later one superseded, as its disclosure_version row was then.
CREATE TABLE disclosure_revision (
  disclosure_key TEXT NOT NULL,
  language TEXT NOT NULL CHECK (language IN ('id', 'en')),
  revision INTEGER NOT NULL,
  object_key TEXT NOT NULL,
  -- ISO instants: when it was stored, and when the next one superseded it.
  stored_at TEXT NOT NULL,
  run_id TEXT,
  -- The Indonesian version's title as read; NULL for an English one.
  title TEXT,
  paths TEXT NOT NULL,
  -- Its listing's digest: a later listing with it makes no revision, so one
  -- IDX lists differently under two days doesn't revise on every run.
  digest TEXT NOT NULL,
  superseded_at TEXT NOT NULL,
  PRIMARY KEY (disclosure_key, language, revision)
) WITHOUT ROWID;

-- The revisions a run added, which its record counts: those it superseded
-- and those still current.
CREATE INDEX disclosure_revision_run ON disclosure_revision (run_id)
WHERE revision > 1;

CREATE INDEX disclosure_version_revised ON disclosure_version (run_id)
WHERE revision > 1;

-- When a run last listed the day comparing held versions for revisions;
-- NULL for a day listed only before. The one-off pass over the older days
-- lists each such complete day from 2026-04-01 on once more.
ALTER TABLE disclosure_day ADD COLUMN revisions_checked_at TEXT;
