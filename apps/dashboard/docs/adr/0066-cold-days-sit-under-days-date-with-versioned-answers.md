# Cold days sit under days/{date}/ with versioned answers

A cold day's R2 keys sit under `days/{date}/`. Its answers sit in a folder named for their stored format's version (`ANSWERS_VERSION`), as each was built for a page, with `status.json` (the broker codes protocol's) and `manifest.json` beside that folder. The folder names the stored answers' format, not the live socket's protocol: protocol 8 changed only live book readings and protocol 9 left stored answers alone, so days already moved stay under `v7`, new days still go there, and order flow events sit there too rather than in the spec's `v9`.

The version is bumped only when a stored answer's format changes, and that change either converts on read or rewrites the days already moved, R2 to R2. A new kind of object changes no stored format: the Order queue levels' snapshots (apinrdw/kumora#994) joined `v7` too, since a day moved without them reads as having recorded none, which is true of every day moved before they shipped, and a bump would hide every day already moved.

An Order queue level's object stores each snapshot in the route's own answer encoding (ADR 0033 in `packages/relay`), so a change to that answer's shape other than a new optional field is a change to a stored format and needs this bump, or a read that converts. Their rollout carries a risk the version can't catch: a day object still on code from before them (mid-deploy, or after a rollback) moves a day that recorded snapshots without their step, then empties itself, so that day's recorded Order queues are lost while the day reads as having recorded none.

Sites:

- `apps/dashboard/src/server/market-live/cold-bucket.ts`

Source: apinrdw/kumora#556, apinrdw/kumora#606, apinrdw/kumora#612
