# A corporate action's row has one write rule

Three writers change a `corporate_action` row: the parse of a kept Stockbit reply, a check of its terms (the parse's own as it keeps a reply, each seal's for the waiting ones, the nightly cron's against IDX's day summaries for the held ones), and an admin on the Corporate actions page. They run in separate requests against one D1, and replies arrive out of order, since a fresh ingest socket is sent the day's again and the relay fetches past years' lists again every week. With no rule between them each undid another's work: a reply that only repeated an action's terms set back to held what the IDX check had applied, and a reply that arrived late replaced the terms a newer reply had listed, and an admin's resolution with them (the review of spec #1113). So each writer owns its columns, and every statement that writes the table is built in `corporate-actions/store.ts`:

- The parse owns the terms (ratio, exercise price, ex-date, Stockbit's id), `source`, the first reply that gave those terms, and the confirmation, the newest reply that listed them, by when the relay received it and then by its id (`confirmed_at` and `confirmed_id`, `archive-migrations/0020_corporate_action_confirmation.sql`). A reply older than the confirmation of a row it matches writes nothing. One that lists the same terms moves the confirmation and nothing else. One that changes them replaces the row whole: its status is a fresh check's, and an admin's resolution goes with the old terms.
- A check owns the status, factor and basis of a row no admin has resolved, only while the row holds the terms the check read, and only forward: waiting, then held, then applied. A check that finds less than an earlier one did, or that read terms a reply has since replaced, changes nothing.
- An admin owns the status, factor, basis and `resolved_by` from the first resolution on, while the row holds the terms the admin's factor was computed from and a status the resolution takes. Otherwise the click answers a Conflict.

Each guard sits in the statement's `WHERE`, so it holds between requests, not only inside one. Undoing this means reviewing every writer's statements against the other two again; the rows already written keep what their last writer left.

Sites:

- `apps/dashboard/src/server/admin/corporate-actions.ts`
- `apps/dashboard/src/server/corporate-actions/idx-check.ts`
- `apps/dashboard/src/server/corporate-actions/parse.ts`
- `apps/dashboard/src/server/corporate-actions/store.ts`

Source: apinrdw/kumora#1113
