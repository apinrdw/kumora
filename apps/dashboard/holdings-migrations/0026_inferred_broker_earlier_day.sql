-- The earlier day an inferred broker match was tried against: the trading day
-- two trading days before the filed one, for a filing that states the
-- settlement day. Ticket apinrdw/kumora#1180, spec #1177.
-- Decision: a broker is inferred only when one alone fits the filing
-- (apps/dashboard/docs/adr/0200-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)

-- built_at stays the filed day's build. The rows matched before this are of
-- an older rule_version, so the next runs match them again.

-- NULL when a broker or several fit the filed day, so none was tried, and
-- when IDX's baked schedule doesn't reach it. A named match it gave has it as
-- matched_day.
ALTER TABLE inferred_broker_match ADD COLUMN earlier_day TEXT;

-- built_days.built_at of earlier_day's build; NULL when it wasn't built. The
-- match stands only while this too is current, a build where there was none
-- included.
ALTER TABLE inferred_broker_match ADD COLUMN earlier_built_at TEXT
CHECK (earlier_built_at IS NULL OR earlier_day IS NOT NULL);
