-- The broker inferred for each holder's buys, or its sells, of one day in an
-- ownership change, or why none is named, and the trades behind it, by the
-- inferred broker run (src/server/inferred-brokers/match-run.ts). Ticket
-- apinrdw/kumora#1179, spec #1177.
-- Decision: a broker is inferred only when one alone fits the filing
-- (apps/dashboard/docs/adr/0200-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)

-- One row per holder, side and transaction day of an ownership change. It
-- stands only while parsed_at is the change's, built_at the matched day's in
-- BrokerTotalsDb's built_days, and rule_version the rule's: any other row is
-- a match of something since replaced, which the next runs match again.
CREATE TABLE inferred_broker_match (
  disclosure_key TEXT NOT NULL,
  -- The holder's number in the change (ownership_change_holder.number).
  holder_number INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('buy', 'sell')),
  -- The transactions' day, as filed, YYYY-MM-DD.
  day TEXT NOT NULL,
  -- `named`; `several` brokers fit; `none` does.
  outcome TEXT NOT NULL CHECK (outcome IN ('named', 'several', 'none')),
  -- The rest of a named one; NULL otherwise. The broker's code.
  broker TEXT,
  -- `exact`: its whole day equals the filing. `price`: it alone traded the
  -- filed lots at every filed price.
  fit TEXT CHECK (fit IN ('exact', 'price')),
  -- The day whose trades it fits.
  matched_day TEXT,
  -- The broker's lots that side: its whole day's when exact, those at the
  -- filed prices when by price.
  broker_lots REAL,
  -- ownership_change.parsed_at of the read it was matched against.
  parsed_at TEXT NOT NULL,
  -- built_days.built_at of the build it was matched against.
  built_at TEXT NOT NULL,
  -- INFERRED_BROKER_VERSION (src/server/inferred-brokers/version.ts).
  rule_version INTEGER NOT NULL,
  PRIMARY KEY (disclosure_key, holder_number, kind, day),
  CHECK (
    (outcome = 'named') = (broker IS NOT NULL)
    AND (outcome = 'named') = (fit IS NOT NULL)
    AND (outcome = 'named') = (matched_day IS NOT NULL)
    AND (outcome = 'named') = (broker_lots IS NOT NULL)
  )
) WITHOUT ROWID;

-- The running trades behind a named broker, keyed as its match. They can add
-- up to less than broker_lots when exact: a day moved to R2 keeps no trade a
-- broker codes walk filled in.
CREATE TABLE inferred_broker_trade (
  disclosure_key TEXT NOT NULL,
  holder_number INTEGER NOT NULL,
  kind TEXT NOT NULL,
  day TEXT NOT NULL,
  -- 1 to N, in trade number order, which is time order.
  number INTEGER NOT NULL,
  -- Epoch ms; NULL for a walk-filled trade, whose time isn't kept.
  time INTEGER,
  price INTEGER NOT NULL,
  lots REAL NOT NULL,
  PRIMARY KEY (disclosure_key, holder_number, kind, day, number)
) WITHOUT ROWID;

-- A run looks the filed transactions up by their day.
CREATE INDEX ownership_change_transaction_by_date
ON ownership_change_transaction (date);
