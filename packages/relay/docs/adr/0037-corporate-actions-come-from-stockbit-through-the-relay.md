# Corporate actions come from Stockbit through the relay

The dashboard needs every split, reverse split and rights issue with its ratio, ex-date and exercise price. IDX's DigitalStatistic lists (`LINK_STOCK_SPLIT`, `LINK_RIGHT_OFFERING`) are reachable from a Worker on `www.idx.id`, but the split list mislabels split against reverse split and its nominals are rounded. The owner chose Stockbit's corporate-action data instead: `GET https://exodus.stockbit.com/corpaction/{stocksplit,reversesplit,rightissue}`, which takes the tab's bearer token, a `year` for history and a `symbol` for one code. Stockbit needs a signed-in session, and the relay is Stockbit's only renewer (a second renewer retires the tab's tokens and signs it out), so the Worker cannot call it. The relay fetches Stockbit's corporate actions from the Stockbit tab once a WIB day and sends the reply up raw in an envelope, as it sends Ajaib's stock code list; the dashboard keeps every reply and parses it. Each corporate action is still checked against the exchange's own previous close on its ex-date before it applies. Undoing this means a Worker-side fetcher for another source and a new parser, and with Stockbit it means the relay keeps a fetch the dashboard no longer reads.

The relay fetches the three lists (`stocksplit`, `reversesplit`, `rightissue`) through the Stockbit pacer at backfill priority, with the access token in the tab's cookies, and sends each 200 reply as a `CorporateActionReply` envelope (ingest protocol 3) carrying its list, the year asked for if any, when it was received, and the raw body. An expired token, no token, or one Stockbit refused with a 401 or 403 is Stockbit signed out for this fetch: it calls nothing until the tab holds another token, and it never calls Stockbit's refresh. A try that called Stockbit and missed waits 5 minutes. A fresh ingest socket is sent the day's replies again, as it is the code list. Whichever trading day's object the socket is on keeps each reply, sealed or not, in ArchiveDb's `corporate_action_reply` (`archive-migrations/0015_corporate_action_reply.sql`), which survives a Production stack destroy; a reply is named by its list, year and receipt time, so the resent envelope is kept once, and triggers refuse any change or removal.

Sites:

- `apps/dashboard/src/server/corporate-actions/parse.ts`
- `apps/dashboard/src/server/corporate-actions/replies.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`
- `apps/extension/src/worker/corporate-actions.ts`
- `packages/relay/src/envelope.ts`

Source: apinrdw/kumora#1113, apinrdw/kumora#1115, apinrdw/kumora#1116
