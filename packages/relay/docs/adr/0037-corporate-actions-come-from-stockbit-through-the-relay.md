---
Status: proposed
Sites: none
---

# Corporate actions come from Stockbit through the relay

The dashboard needs every split, reverse split and rights issue with its ratio, ex-date and exercise price. IDX's DigitalStatistic lists (`LINK_STOCK_SPLIT`, `LINK_RIGHT_OFFERING`) are reachable from a Worker on `www.idx.id`, but the split list mislabels split against reverse split and its nominals are rounded. The owner chose Stockbit's corporate-action data instead: `GET https://exodus.stockbit.com/corpaction/{stocksplit,reversesplit,rightissue}`, which takes the tab's bearer token, a `year` for history and a `symbol` for one code. Stockbit needs a signed-in session, and the relay is Stockbit's only renewer (a second renewer retires the tab's tokens and signs it out), so the Worker cannot call it. The relay fetches Stockbit's corporate actions from the Stockbit tab once a WIB day and sends the reply up raw in an envelope, as it sends Ajaib's stock code list; the dashboard keeps every reply and parses it. Each corporate action is still checked against the exchange's own previous close on its ex-date before it applies. Undoing this means a Worker-side fetcher for another source and a new parser, and with Stockbit it means the relay keeps a fetch the dashboard no longer reads.

Sites: none until the implementing PR, which replaces this with its sites.

Source: none
