# Extension

The relay: an unpacked Chrome MV3 extension that reads the owner's signed-in broker tabs and sends their raw frames to the dashboard's trading-day Durable Object. Words from `packages/relay/GLOSSARY.md` and `apps/dashboard/GLOSSARY.md`: **relay**, **feed**, **ingest envelope**, **ingest token**, **streaming hours**, **Order queue**, **Queue lot**.

## Language

**Broker tab**:
A tab of a broker site (Stockbit or Ajaib) the owner keeps open and signed in. Its content script opens the relay's own sockets from the tab's origin; with no broker tab open, that feed is unavailable.
_Avoid_: page socket, source tab

**Connection**:
One of a broker site's two relay sockets, A or B. B opens on the tick after A's first frame, and at most one connection opens per tick. On Ajaib, connection A (or B) is four sockets, one per stream: the trade tape, whose socket is the connection's freshness, and the three on-demand streams, whose frames go up marked as theirs.
_Avoid_: stream, channel

**Tick**:
The service worker's 10 s heartbeat. A connection quiet since the last tick sends its ping; one still unanswered at the next tick reopens. In e2e a changed test clock offset also ticks at once.
_Avoid_: interval, poll

**Target**:
A dashboard the relay sends envelopes to over its own ingest socket: always Production, plus at most one extra target (Staging, a Preview or a Dev stage) set on the options page. The dashboard picks the trading-day object at the socket's handshake, by the WIB date, so the socket is reopened when the date changes.
_Avoid_: destination, stage (a target names a Stage's dashboard, not the Stage)

**Target state**:
What a target's ingest socket is doing: off (no token), connecting, connected, retrying, token rejected (`4403`) or reload extension (`4426`). The last two stop retrying until the target's settings change. A broker codes POST or status GET refused with a 401 or 426 puts the target in the same two states. On the extra target, a broker codes request that fails for any other reason shows retrying.
_Avoid_: status

**On-demand codes**:
The codes the trading-day objects ask the relay to keep subscribed on Ajaib's `PRICE`, `INDICATIVE` and `ORDER_BOOK_CUSTOM` streams: the union across both targets. Each code is subscribed once per socket; a change sends only the difference. A code a target newly asks for that a socket already holds is sent UNSUBSCRIBE then SUBSCRIBE, so that Ajaib sends that target its whole book. Spec #138 ("The extension") documents the whole book on subscribing: `ORDER_BOOK_CUSTOM` sends its own `is_initial` snapshot, then deltas. That it sends one again after the pair is inferred from Ajaib's own page sending the pair on a code change, not yet observed.
_Avoid_: watchlist codes

**Code list**:
Ajaib's stock code list, fetched once a WIB day from the Ajaib tab with the page's own headers and sent up raw, and again to each target's fresh socket after its token when it is that socket's day's. Stockbit's channel message lists every code on it, an earlier day's until the day's fetch answers.
_Avoid_: universe

**Corporate-action fetch**:
Stockbit's split, reverse split, rights issue and bonus issue lists, fetched once a WIB day from the Stockbit tab with the tab's own sign-in and sent up raw, and again to each target's fresh socket when it is that socket's day's. It never renews the sign-in: with no token, an expired one or one Stockbit refused, it waits for the tab's next token. The options page shows when the day's lists were last all kept and why the last try failed.
_Avoid_: corporate-action sync

**Corporate-action backfill**:
Every list of the corporate-action fetch for each calendar year from 2025, the year of the History walk's first day, through the current year, fetched under the fetch's own rules while Production's socket is open. A reply goes up as it is fetched and never to a later socket, and nothing tells the relay it arrived, so the whole backfill runs again a week after it last finished. One cut short goes on with only the lists it lacks; the options page shows how many are kept and when it last finished.
_Avoid_: corporate-action history sync

**Streaming window**:
Where the relay's schedule clock is: closed (outside 08:40–16:35 WIB on trading days, every socket closed), auction (pre-opening and pre-closing, a dropped connection reconnects but none opens fresh) or open.
_Avoid_: market hours

**Ajaib account id**:
The number Ajaib's subscribe frames carry as `id`, read from the `sub` claim of an Ajaib access token: the Ajaib tab's own, once the page has made a REST call, else the PIN sign-in's. Until either is seen, frames go without it.
_Avoid_: user id (Stockbit's subscribe has its own `user_id`)

**PIN sign-in**:
The owner's 6-digit Ajaib PIN, entered on the options page and kept in `chrome.storage.session` only, until Chrome closes. The Ajaib tab checks each entry once with Ajaib's PIN validate call to get an access token; the sign-in's state, not the PIN's removal, keeps it to once. The extension types the kept PIN into Ajaib's lock screen, once per lock, and only after its sign-in succeeded. A PIN whose sign-in ended any other way, or that the lock screen was not seen to accept, is wiped and never tried again; only a new entry is.
_Avoid_: login, PIN retry

**Ajaib locked**:
Ajaib's idle PIN lock showing on the relayed tab with no way for the extension to unlock it: no PIN kept, the kept one refused, or no lock screen boxes found. The extension keeps the lock away with a synthetic `mousemove` every 10 minutes, and records this cause for the options page and badge when it shows anyway.
_Avoid_: PIN lock (the screen itself), signed out

**Walk token**:
The Ajaib access token a post-close walk's call sends: the one in the Ajaib tab's `trade_access_token` cookie at the moment of the call, else the page's own, else the PIN sign-in's, the first of them not a refused token. Ajaib rotates it, so it is never reused from an earlier call.
_Avoid_: page token (that is only a fallback), session

**Refused token**:
A walk token the walks never send again: Ajaib answered a call made with it with a 401, two calls in a row with it got no answer, or it is past its expiry.
_Avoid_: expired token (expiry is one way of three)

**Stall cause**:
Why an Ajaib walk's last call failed while it retries in place: a refused token, no answer, or a timeout, with how many calls in a row have failed and whether the walk token changed meanwhile. The Broker codes card shows it until a call answers.
_Avoid_: error, stuck reason

**Stall record**:
What is kept of one stall of an Ajaib walk (the tape or Done Details) after the card stops showing its stall cause: when its first failed call was sent and when a call answered or the walk ended, the day and where the walk was (the tape's pass and page, or the Done Details code, its pass and its page), the last failure's kind, failures in a row, whether the walk token changed, each kind's count and the tab reloads meanwhile. The last 50 live in `chrome.storage.session`, and Copy diagnostics lists them. One the worker never ended stays open. Never a token, a header or a path.
_Avoid_: stall log, retry history

**Checked day**:
An older trading day still incomplete after its one gap walk from Stockbit, on a later evening than its own, fetched every missing range: Stockbit's tape doesn't have its holes. The options page marks it checked with its missing count. Which walks pass it over, and when: `apps/extension/docs/adr/0029-a-gap-walk-checks-an-older-day-once.md`.
_Avoid_: given-up day (Stockbit answering with no rows gives a day up), done day

**Stockbit renewal**:
The relay trading the Stockbit sign-in's refresh token for a new access and refresh token, while the streaming window is closed and the access token would expire before the next window ends. The new pair goes into the tab's own sign-in cookies, then the Stockbit tab reloads. The relay is Stockbit's only renewer: a renewal retires both old tokens, and a page that refreshes with a retired one signs itself out.
_Avoid_: token refresh (the page's own, on a 401), reload before expiry (a reload alone renews nothing)

**Stockbit signed out**:
The Stockbit tab holds no access token the relay may use: it expired, or a renewal was refused. The relay stops renewing until a new sign-in, and the options page and badge show it beside the token's expiry.
_Avoid_: session expired, logged out

**Static headers**:
The Ajaib page's REST request headers other than its token (`Authorization`) and `X-Device-Signature`, with the page's API base. The extension keeps the page's latest in `chrome.storage.session` until Chrome closes, and a reloaded tab's walk calls send them with the walk token until the page makes a call of its own.
_Avoid_: page headers (those include the token)
