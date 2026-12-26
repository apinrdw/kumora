# The Insider tab's page key names a place in either source

The Insider tab pages one list of two sources: ownership changes, which SQL reads 50 at a time from `ownership_change`, and the KSEI moves no ownership change accounts for, which are matched on read and stored nowhere. Its `older` and `newer` params are in links members share. A page key was a disclosure key, and those links must keep opening.

So a page key is one of two forms, told apart by how it starts, and both name a place in one order:

- **An ownership change's** is its disclosure key, as before: `20261124230949-02894/FMS/OPS-BTIM/XI/26`.
- **A KSEI move's** is `KSEI:<its trading day>:<its holder's identity in the stock>`: `KSEI:2026-11-09:DANA LESTARI#1`. One holder identity has one line a day, so no two moves tie.
- **The order** is by day, newest first, an ownership change's published day and a move's trading day. Within a day ownership changes come first, by publish time and then disclosure key, the latest first, and the moves follow by identity.

A move's key is compared by its own day and identity, never looked up. An ownership change read later folds the move into its row, and the link still opens at the same place. A disclosure key no ownership change has still opens an empty page that links the newest, and so does a place with nothing past it any more, once a page's last move folds. The tab says of such a page only that it is empty: the ownership changes past its other side aren't read.

Rejected:

- An offset or a page number: an ownership change read, or a move folded, shifts every later page, so Older would skip or repeat rows.
- One cursor for each source: a link shared before has only one, and two can disagree.
- A key made of the day alone: a day can hold more rows than a page.

Undoing this means keeping a reader for both forms, since links in both are shared, or breaking those links.

Sites:

- `apps/dashboard/src/domain/ownership-changes.ts`
- `apps/dashboard/src/server/ownership-changes/insider-list.ts`
- `apps/dashboard/src/server/ownership-changes/stock-page.ts`

Source: apinrdw/kumora#1173
