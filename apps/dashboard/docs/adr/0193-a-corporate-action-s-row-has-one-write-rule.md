# A corporate action's row has one write rule

Three writers change a `corporate_action` row: the parse of a kept Stockbit reply, a check of its terms (the parse's own as it keeps a reply, each seal's for the waiting ones, the nightly cron's against IDX's day summaries for the held ones), and an admin on the Corporate actions page. They run in separate requests against one D1, and replies arrive out of order, since a fresh ingest socket is sent the day's again and the relay fetches past years' lists again every week. With no rule between them each undid another's work: a reply that only repeated an action's terms set back to held what the IDX check had applied, and a reply that arrived late replaced the terms a newer reply had listed, and an admin's resolution with them (the review of spec #1113). So each writer owns its columns, and every statement that writes the table is built in `corporate-actions/store.ts`:

- The parse owns the terms (ratio, exercise price, ex-date, Stockbit's id), `source`, the first reply that gave those terms, and the confirmation, the newest reply that listed them, by when the relay received it and then by its id (`confirmed_at` and `confirmed_id`, `archive-migrations/0020_corporate_action_confirmation.sql`). A reply's action matches the row at its code, kind and ex-date and the row that carries its Stockbit id, which a corrected ex-date leaves elsewhere. A reply older than the confirmation of either writes nothing. The newest removes the row at the other ex-date. Where the row holds the same terms it moves the confirmation and nothing else. Where it changes them it replaces the row whole: its status is a fresh check's, and an admin's resolution goes with the old terms. The parse reads nothing of the table before it writes: one action's statements run in one batch, which D1 runs whole, and each decides in its own `WHERE` over both rows as they stand then. Two parses that each decided from an earlier read left one Stockbit action two rows, at its old ex-date and its new, and both adjusted the read (the second review of spec #1113). So no two rows carry one Stockbit id either, which a unique index refuses whatever writes them (`archive-migrations/0021_corporate_action_one_row_per_stockbit_id.sql`).
- A check owns the status, factor and basis of a row no admin has resolved, only while the row holds the terms the check read, and only forward: waiting, then held, then applied. A check that finds less than an earlier one did, or that read terms a reply has since replaced, changes nothing.
- An admin owns the status, factor, basis and `resolved_by` from the first resolution on, while the row holds the terms the admin's factor was computed from and a status the resolution takes. Otherwise the click answers a Conflict.

Each guard sits in the statement's `WHERE`, so it holds between requests, not only inside one. Undoing this means reviewing every writer's statements against the other two again; the rows already written keep what their last writer left.

Sites:

- `apps/dashboard/src/server/admin/corporate-actions.ts`
- `apps/dashboard/src/server/corporate-actions/idx-check.ts`
- `apps/dashboard/src/server/corporate-actions/parse.ts`
- `apps/dashboard/src/server/corporate-actions/store.ts`

Source: apinrdw/kumora#1113
