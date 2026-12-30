# Reading production data

Use this when research, a measurement or a parser's test needs real data from a deployed stage. Rows in D1 and files in R2 need no cookie: see **Stored rows and files**. Neither do Production's logs: see **Workers Logs**. The rest is for a sealed day's trades, candles or book chunks, whose GETs are read-only and signed-in. `packages/relay/src/recorded-day.ts` lists their paths, and `target.ts` in `packages/deploy` builds each stage's URL.

## The session cookie

1. Ask the owner with `request_secret` (file delivery) for **the value of the `__Secure-better-auth.session_token` cookie**, from DevTools → Application → Cookies on the stage's dashboard. Name that cookie in the label. A request for "the Cookie header" gets back a `Set-Cookie` for `session_data`, which is only the session cache, and the owner has to paste a second time (wayfinder #256, 2026-11-13).
2. Send it as `Cookie: __Secure-better-auth.session_token=<value>`, reading the value from the secret file inside the command. Never print it.
3. Check it with one GET of the day strip (`DayStripPath`) before a long run. `{"error":"Unauthorized"}` means the wrong cookie.

## Stored rows and files

The owner's saved wrangler login reads both. It can also write, so send only `SELECT` and `get`. Wrangler isn't in the repo; run it as `npx -y wrangler@4`. Every command and answer below was seen on 2026-12-26.

- **Names.** Bucket names are cut short and many omit the stage, so read Production's databases and buckets from its Worker's bindings: `GET https://api.cloudflare.com/client/v4/accounts/<account id>/workers/scripts/kumora-dashboard/settings`, with `oauth_token` from `~/.config/.wrangler/config/default.toml` as the bearer token, read inside the command. `wrangler whoami` prints the account id and refreshes an expired token.
- **Rows.** `wrangler d1 execute <database id> --remote --json --command "SELECT …"`.
- **Files.** `wrangler r2 object get "<bucket>/<key>" --remote --file <path>`. Take the key from its row (`disclosure_attachment.object_key` in ArchiveDb), and write each `%` in it as `%25`, or wrangler answers "The specified key does not exist".
- **IDX's own copy.** `https://www.idx.id/<path>` answers curl; `www.idx.co.id` answers 403.

## Workers Logs

- **Read Production's Workers Logs through the owner's Alchemy profile.** `~/.alchemy/profiles/default/cloudflare.json` holds an OAuth login with `workers-observability.read`. When it has expired, refresh it at `https://dash.cloudflare.com/oauth2/token` (`grant_type=refresh_token` with the profile's `clientId`) and write both new tokens back, since the refresh token rotates. Then POST `/accounts/<accountId>/workers/observability/telemetry/query` with `view: "events"` and a filter on `$metadata.service` = `kumora-dashboard`. Filters on `$workers.event.path` = `/ingest`, `$metadata.message` = `close` (with `$workers.event.code`) and `$workers.cpuTimeMs` find reconnects, socket closes and long turns. Issue #603 was settled this way.
- **A trading-day log line's time can be another event's.** The Worker's clock stands still while it computes, and Effect fibers forked from a timer log under whichever event is running. A close handler that runs while the :05 flush holds the turn therefore logs at the flush's instant. Many forked fibers' lines are never kept at all (the per-minute "Rows written" mostly don't appear). Use each event's `wallTimeMs` and `cpuTimeMs` rather than the log lines' times.

## Where the files go

- **What you fetch, and copies made from it,** go in `~/.cache/kumora-<issue>/`, deleted when the work ends. The scratchpad is on `/tmp`, a tmpfs every session shares, and one triage's converted PDFs filled it (#1175).
- **The scripts that fetched or measured it** go in `~/.t3/notes/kumora/<issue>/`, named in the issue. That triage deleted its scripts with its files, so the implementer wrote them again.

## Measuring

- Node's `fetch` decodes `Content-Encoding` itself, so its body is already plain. Decoding it again throws `Decompression failed`. For the bytes on the wire, use `curl --compressed -w '%{size_download}'`.
- The tape GET answers 200 trades per request, so walking a whole-market window is slow: 10 minutes at the open took several minutes of requests. Run a short sample end to end before the full walk, and cache each window's result so a later failure doesn't throw it away.
