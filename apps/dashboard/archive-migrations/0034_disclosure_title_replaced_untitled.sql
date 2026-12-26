-- A version replaced by one with no title leaves the title search (spec
-- apinrdw/kumora#1132's review): 0033's disclosure_title_added fired only for
-- a titled version, so an INSERT OR REPLACE of an untitled one (the e2e
-- seeds) kept the old title's row and its index entry. The trigger now takes
-- the old row out for every Indonesian version, and adds a row only for a
-- titled one. 0033 stays as Previews applied it.
-- Decision: disclosure title search is a rebuildable FTS5 table in ArchiveDb
-- (apps/dashboard/docs/adr/0197-disclosure-title-search-is-a-rebuildable-fts5-table-in-archivedb.md)
DROP TRIGGER disclosure_title_added;

CREATE TRIGGER disclosure_title_added
AFTER INSERT ON disclosure_version
WHEN NEW.language = 'id'
BEGIN
  DELETE FROM disclosure_title WHERE disclosure_key = NEW.disclosure_key;
  INSERT INTO disclosure_title (disclosure_key, title)
  SELECT NEW.disclosure_key, NEW.title WHERE NEW.title IS NOT NULL;
END;
