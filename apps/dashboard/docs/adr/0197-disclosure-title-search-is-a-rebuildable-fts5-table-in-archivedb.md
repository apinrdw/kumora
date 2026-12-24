---
Status: accepted
---

# Disclosure title search is a rebuildable FTS5 table in ArchiveDb

The Disclosure list searches Indonesian titles by any part of a word, 3 characters or more, case ignored, across about 260,000 disclosures. A `LIKE '%term%'` over `disclosure_version` reads every title on every page, so the search reads an FTS5 index with the `trigram` tokenizer instead, which answers a substring of 3 or more characters from its index. D1 accepts it: on 2026-12-24 a throwaway D1 (APAC, SIN) created the table, matched `"KEPEMI"` in `Laporan Kepemilikan Saham`, and filled 260,000 generated titles of about 100 characters in one statement in 7.3 s, inside D1's 30 s a query, the index taking about 167 MB. So `archive-migrations/0033_disclosure_title_search.sql` fills it in one migration, not in bounded batches.

The index is derived data: every row comes from `disclosure_version`. `disclosure_version` is `WITHOUT ROWID` and an FTS5 table deletes a row only by its rowid, so `disclosure_title` holds each Indonesian version's key and title under a rowid of its own, kept by triggers on `disclosure_version` that only ever insert or delete its rows, and `disclosure_title_search` indexes it as external content, kept by triggers on `disclosure_title`. A search orders by key, never by rank, and combines with the other filters by AND. It starts at its matches in the index, so it reads and sorts every match: a term most titles hold costs about as many rows as there are titles, which an admin page can afford.

A D1 export refuses a database with a virtual table. A clone of ArchiveDb (ADR 0124) therefore first drops `disclosure_title_search` with its two triggers (`disclosure_title_search_added` and `_removed`), which leaves every write working and `disclosure_title` current. A migration after the clone creates them again and rebuilds the index from `disclosure_title` (`INSERT INTO disclosure_title_search (disclosure_title_search) VALUES ('rebuild')`), as 0033 does. Until it runs, a title search fails and the rest of the list works.

Considered: `LIKE` over `disclosure_version` (a full scan a page); FTS5's default `unicode61` tokenizer (matches whole words or their prefixes, not any part of a word); and an FTS5 table holding the key itself (deleting by a key it can't index scans the whole table).

Sites:

- `apps/dashboard/src/server/disclosures/disclosure-list.ts`

Source: apinrdw/kumora#1136
