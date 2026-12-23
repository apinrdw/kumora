-- Each disclosure's category (ticket apinrdw/kumora#1103, spec #1099), kept
-- on its Indonesian version, and how many disclosures each category holds.
-- Decision: a disclosure category is decided from its listing alone
-- (apps/dashboard/docs/adr/0194-a-disclosure-category-is-decided-from-its-listing-alone.md)

-- An Indonesian version's category, as categoryOf in
-- src/server/disclosures/disclosure-category.ts decides it; null until it is
-- decided, and for an English version.
ALTER TABLE disclosure_version ADD COLUMN category TEXT;

-- The rules version (CATEGORY_RULES there) its category was decided under; 0
-- before any.
ALTER TABLE disclosure_version ADD COLUMN category_rules INTEGER NOT NULL DEFAULT 0;

-- The versions a run decides again (CATEGORIES_LEFT in
-- src/server/disclosures/disclosure-index.ts): those whose fields are read,
-- decided under older rules than a run's.
CREATE INDEX disclosure_version_category_rules ON disclosure_version (category_rules)
WHERE language = 'id' AND fields IS NOT NULL;

-- How many disclosures each category holds: a disclosure is its Indonesian
-- version's category, or 'uncategorized' while that is undecided or only its
-- English version is stored. Counting them on each read of the admin page
-- would read every disclosure, ~270k, so the triggers below keep the counts
-- as the versions change.
CREATE TABLE disclosure_category_count (
  category TEXT PRIMARY KEY,
  disclosures INTEGER NOT NULL
) WITHOUT ROWID;

-- Every disclosure stored so far is undecided.
INSERT INTO disclosure_category_count (category, disclosures)
SELECT 'uncategorized', COUNT(DISTINCT disclosure_key) FROM disclosure_version
WHERE true
ON CONFLICT (category) DO NOTHING;

CREATE TRIGGER disclosure_category_count_id_added
AFTER INSERT ON disclosure_version WHEN NEW.language = 'id'
BEGIN
  INSERT INTO disclosure_category_count (category, disclosures)
  VALUES (COALESCE(NEW.category, 'uncategorized'), 1)
  ON CONFLICT (category) DO UPDATE SET disclosures = disclosures + 1;
  UPDATE disclosure_category_count SET disclosures = disclosures - 1
  WHERE category = 'uncategorized' AND EXISTS (
    SELECT 1 FROM disclosure_version
    WHERE disclosure_key = NEW.disclosure_key AND language = 'en'
  );
END;

CREATE TRIGGER disclosure_category_count_en_added
AFTER INSERT ON disclosure_version WHEN NEW.language = 'en' AND NOT EXISTS (
  SELECT 1 FROM disclosure_version
  WHERE disclosure_key = NEW.disclosure_key AND language = 'id'
)
BEGIN
  INSERT INTO disclosure_category_count (category, disclosures)
  VALUES ('uncategorized', 1)
  ON CONFLICT (category) DO UPDATE SET disclosures = disclosures + 1;
END;

CREATE TRIGGER disclosure_category_count_decided
AFTER UPDATE OF category ON disclosure_version
WHEN NEW.language = 'id'
AND COALESCE(OLD.category, 'uncategorized') IS NOT COALESCE(NEW.category, 'uncategorized')
BEGIN
  UPDATE disclosure_category_count SET disclosures = disclosures - 1
  WHERE category = COALESCE(OLD.category, 'uncategorized');
  INSERT INTO disclosure_category_count (category, disclosures)
  VALUES (COALESCE(NEW.category, 'uncategorized'), 1)
  ON CONFLICT (category) DO UPDATE SET disclosures = disclosures + 1;
END;

CREATE TRIGGER disclosure_category_count_id_removed
AFTER DELETE ON disclosure_version WHEN OLD.language = 'id'
BEGIN
  UPDATE disclosure_category_count SET disclosures = disclosures - 1
  WHERE category = COALESCE(OLD.category, 'uncategorized');
  INSERT INTO disclosure_category_count (category, disclosures)
  SELECT 'uncategorized', 1 FROM disclosure_version
  WHERE disclosure_key = OLD.disclosure_key AND language = 'en'
  ON CONFLICT (category) DO UPDATE SET disclosures = disclosures + 1;
END;

CREATE TRIGGER disclosure_category_count_en_removed
AFTER DELETE ON disclosure_version WHEN OLD.language = 'en' AND NOT EXISTS (
  SELECT 1 FROM disclosure_version
  WHERE disclosure_key = OLD.disclosure_key AND language = 'id'
)
BEGIN
  UPDATE disclosure_category_count SET disclosures = disclosures - 1
  WHERE category = 'uncategorized';
END;
