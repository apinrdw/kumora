-- Title search on the Disclosure list (ticket apinrdw/kumora#1136, spec
-- #1132): any part of an Indonesian version's title, 3 characters or more,
-- case ignored, through FTS5's trigram tokenizer.
--
-- disclosure_title holds each Indonesian version's key and title while its
-- title is read, under a rowid of its own: disclosure_version is WITHOUT
-- ROWID, and an FTS5 table finds a row to delete only by its rowid.
-- disclosure_title_search indexes disclosure_title's titles as its external
-- content, so each title is stored once more, not twice. Triggers on
-- disclosure_version keep disclosure_title, and triggers on disclosure_title
-- keep the index, so dropping the index and its two triggers leaves every
-- write to disclosure_version working. A row of disclosure_title is only
-- ever inserted or deleted, never updated.
--
-- Both are derived from disclosure_version. A D1 export refuses a database
-- with a virtual table, so a clone of ArchiveDb drops disclosure_title_search
-- and its triggers first, and a migration after the clone creates them again
-- and rebuilds the index from disclosure_title, as this one does.
-- Decision: disclosure title search is a rebuildable FTS5 table in ArchiveDb
-- (apps/dashboard/docs/adr/0197-disclosure-title-search-is-a-rebuildable-fts5-table-in-archivedb.md)

CREATE TABLE disclosure_title (
  id INTEGER PRIMARY KEY,
  disclosure_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL
);

INSERT INTO disclosure_title (disclosure_key, title)
SELECT disclosure_key, title FROM disclosure_version
WHERE language = 'id' AND title IS NOT NULL;

-- An INSERT OR REPLACE of a version (the e2e seeds) fires no delete trigger
-- for the row it replaces, and lends its REPLACE to this INSERT, which would
-- then drop the old title's row without taking it out of the index. So the
-- old row goes first, through its own trigger, even when the new version has
-- no title.
CREATE TRIGGER disclosure_title_added
AFTER INSERT ON disclosure_version
WHEN NEW.language = 'id'
BEGIN
  DELETE FROM disclosure_title WHERE disclosure_key = NEW.disclosure_key;
  INSERT INTO disclosure_title (disclosure_key, title)
  SELECT NEW.disclosure_key, NEW.title WHERE NEW.title IS NOT NULL;
END;

CREATE TRIGGER disclosure_title_changed
AFTER UPDATE OF title ON disclosure_version
WHEN NEW.language = 'id' AND OLD.title IS NOT NEW.title
BEGIN
  DELETE FROM disclosure_title WHERE disclosure_key = OLD.disclosure_key;
  INSERT INTO disclosure_title (disclosure_key, title)
  SELECT NEW.disclosure_key, NEW.title WHERE NEW.title IS NOT NULL;
END;

CREATE TRIGGER disclosure_title_removed
AFTER DELETE ON disclosure_version
WHEN OLD.language = 'id' AND OLD.title IS NOT NULL
BEGIN
  DELETE FROM disclosure_title WHERE disclosure_key = OLD.disclosure_key;
END;

-- Filled in one statement: about 260,000 titles took 7.3 s on a real D1 on
-- 2026-12-24, inside its 30 s a query.
CREATE VIRTUAL TABLE disclosure_title_search USING fts5 (
  title,
  content = 'disclosure_title',
  content_rowid = 'id',
  tokenize = 'trigram'
);

INSERT INTO disclosure_title_search (disclosure_title_search)
VALUES ('rebuild');

CREATE TRIGGER disclosure_title_search_added
AFTER INSERT ON disclosure_title
BEGIN
  INSERT INTO disclosure_title_search (rowid, title)
  VALUES (NEW.id, NEW.title);
END;

CREATE TRIGGER disclosure_title_search_removed
AFTER DELETE ON disclosure_title
BEGIN
  INSERT INTO disclosure_title_search (disclosure_title_search, rowid, title)
  VALUES ('delete', OLD.id, OLD.title);
END;
