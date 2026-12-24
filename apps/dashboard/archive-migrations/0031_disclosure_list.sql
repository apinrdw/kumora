-- The Disclosure list's filters (ticket apinrdw/kumora#1133, spec #1132):
-- a disclosure is its Indonesian version, so each index holds only those, in
-- key order within a category or a stock code. A page of either filter then
-- reads about 51 index rows newest first, at any depth, the keyset cursor
-- being the key itself, and a day range is a key range within it
-- (src/server/disclosures/disclosure-list.ts). A null category is Not
-- categorized yet, which the index holds too.
CREATE INDEX disclosure_version_category_key
ON disclosure_version (category, disclosure_key)
WHERE language = 'id';

CREATE INDEX disclosure_version_stock_key
ON disclosure_version (stock_code, disclosure_key)
WHERE language = 'id';
