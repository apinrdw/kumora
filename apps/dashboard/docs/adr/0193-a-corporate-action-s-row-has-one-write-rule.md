# A corporate action's row has one write rule

Three writers change a `corporate_action` row: the parse of a kept Stockbit reply, a check of its terms (the parse's own as it keeps a reply, each seal's for the waiting ones, the nightly cron's against IDX's day summaries for the held ones), and an admin on the Corporate actions page. They run in separate requests against one D1, and replies arrive out of order, since a fresh ingest socket is sent the day's again and the relay fetches past years' lists again every week. With no rule between them each undid another's work: a reply that only repeated an action's terms set back to held what the IDX check had applied, and a reply that arrived late replaced the terms a newer reply had listed, and an admin's resolution with them (the review of spec #1113). So each writer owns its columns, and every statement that writes the table is built in `corporate-actions/store.ts`:

- The parse owns the terms (ratio, exercise price, payout day, ex-date, Stockbit's id), `source`, the first reply that gave those terms, and the confirmation, the newest reply that listed them, by when the relay received it and then by its id (`confirmed_at` and `confirmed_id`, `archive-migrations/0020_corporate_action_confirmation.sql`). A reply's action matches the row at its code, kind and ex-date and the row that carries its Stockbit id, which a corrected ex-date leaves elsewhere. A reply older than the confirmation of either writes nothing. The newest removes the row at the other ex-date. Where the row holds the same terms it moves the confirmation and nothing else. Where it changes them it replaces the row whole: its status is a fresh check's, and an admin's resolution goes with the old terms. The parse reads nothing of the table before it writes: one action's statements run in one batch, which D1 runs whole, and each decides in its own `WHERE` over both rows as they stand then. Two parses that each decided from an earlier read left one Stockbit action two rows, at its old ex-date and its new, and both adjusted the read (the second review of spec #1113). So no two rows carry one Stockbit id either, which a unique index refuses whatever writes them (`archive-migrations/0021_corporate_action_one_row_per_stockbit_id.sql`).
- A check owns the status, factor and basis of a row no admin has resolved, only while the row holds the terms the check read, and only forward: waiting, then held, then applied. A check that finds less than an earlier one did, or that read terms a reply has since replaced, changes nothing.
- An admin owns the status, factor, basis and `resolved_by` from the first resolution on, while the row is still the one the Corporate actions page showed and holds a status the resolution takes. Every click sends the row as the page showed it: its terms, status, factor, basis and resolver. The factor from Stockbit's terms is computed from the terms sent, and the one statement that writes the resolution names all of them in its `WHERE`. A click that named only the action's key resolved whatever the row held by then, so a reply's correction between the page's load and the click was applied unread (the second review of spec #1113). A row a reply, a check or another admin changed since answers a Conflict, and the admin reloads.

Each guard sits in the statement's `WHERE`, so it holds between requests, not only inside one, and no writer decides from a read it made earlier: what a writer knew of the row, it names in the statement.

One reply can list two bonus issues of one code on one ex-date, bonus shares and a stock dividend (KLAS, November 2024), which share a row's place. The row takes the one of the lowest Stockbit id, whatever order they come in, and a warning is logged. The two together set the exchange's previous close, so the check holds that row (ADR 0192) and an admin settles it. Had each written in turn, every reply would have replaced the row twice and dropped the admin's resolution with it. A row for their sum would be terms Stockbit never gave (apinrdw/kumora#1375).

Undoing this means reviewing every writer's statements against the other two again; the rows already written keep what their last writer left.

Sites:

- `apps/dashboard/src/components/admin/corporate-actions/corporate-actions-table.tsx`
- `apps/dashboard/src/server/admin/corporate-actions.functions.ts`
- `apps/dashboard/src/server/admin/corporate-actions.ts`
- `apps/dashboard/src/server/corporate-actions/idx-check.ts`
- `apps/dashboard/src/server/corporate-actions/parse.ts`
- `apps/dashboard/src/server/corporate-actions/store.ts`

Source: apinrdw/kumora#1113, apinrdw/kumora#1375
