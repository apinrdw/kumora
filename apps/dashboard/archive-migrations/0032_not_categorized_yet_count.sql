-- Counts the disclosures Not categorized yet (GLOSSARY.md) under a key of
-- their own, 'not-categorized-yet', apart from 'uncategorized' (ticket
-- apinrdw/kumora#1134, spec #1132): a disclosure whose Indonesian version is
-- stored with its category still null. 'uncategorized' keeps those decided
-- as no category and those whose English version alone is stored. The
-- triggers of 0024_disclosure_category.sql that read an Indonesian version's
-- category are rewritten, and the counts recounted once. The key is
-- NOT_CATEGORIZED_YET in src/server/disclosures/disclosure-category.ts, which
-- the dashboard reads the count by: change both together.
-- Decision: a disclosure category is decided from its listing alone
-- (apps/dashboard/docs/adr/0194-a-disclosure-category-is-decided-from-its-listing-alone.md)

DROP TRIGGER disclosure_category_count_id_added;
DROP TRIGGER disclosure_category_count_decided;
DROP TRIGGER disclosure_category_count_id_removed;

DELETE FROM disclosure_category_count;

INSERT INTO disclosure_category_count (category, disclosures)
SELECT category, COUNT(*) FROM (
  SELECT COALESCE(category, 'not-categorized-yet') AS category
  FROM disclosure_version WHERE language = 'id'
  UNION ALL
  SELECT 'uncategorized' FROM disclosure_version AS en
  WHERE language = 'en' AND NOT EXISTS (
    SELECT 1 FROM disclosure_version
    WHERE disclosure_key = en.disclosure_key AND language = 'id'
  )
)
GROUP BY category;

CREATE TRIGGER disclosure_category_count_id_added
AFTER INSERT ON disclosure_version WHEN NEW.language = 'id'
BEGIN
  INSERT INTO disclosure_category_count (category, disclosures)
  VALUES (COALESCE(NEW.category, 'not-categorized-yet'), 1)
  ON CONFLICT (category) DO UPDATE SET disclosures = disclosures + 1;
  UPDATE disclosure_category_count SET disclosures = disclosures - 1
  WHERE category = 'uncategorized' AND EXISTS (
    SELECT 1 FROM disclosure_version
    WHERE disclosure_key = NEW.disclosure_key AND language = 'en'
  );
END;

CREATE TRIGGER disclosure_category_count_decided
AFTER UPDATE OF category ON disclosure_version
WHEN NEW.language = 'id' AND OLD.category IS NOT NEW.category
BEGIN
  UPDATE disclosure_category_count SET disclosures = disclosures - 1
  WHERE category = COALESCE(OLD.category, 'not-categorized-yet');
  INSERT INTO disclosure_category_count (category, disclosures)
  VALUES (COALESCE(NEW.category, 'not-categorized-yet'), 1)
  ON CONFLICT (category) DO UPDATE SET disclosures = disclosures + 1;
END;

CREATE TRIGGER disclosure_category_count_id_removed
AFTER DELETE ON disclosure_version WHEN OLD.language = 'id'
BEGIN
  UPDATE disclosure_category_count SET disclosures = disclosures - 1
  WHERE category = COALESCE(OLD.category, 'not-categorized-yet');
  INSERT INTO disclosure_category_count (category, disclosures)
  SELECT 'uncategorized', 1 FROM disclosure_version
  WHERE disclosure_key = OLD.disclosure_key AND language = 'en'
  ON CONFLICT (category) DO UPDATE SET disclosures = disclosures + 1;
END;
