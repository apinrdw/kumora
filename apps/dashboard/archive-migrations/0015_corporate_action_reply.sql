-- Every reply of Stockbit's corporate-action lists the relay sent up (spec
-- apinrdw/kumora#1113, issue apinrdw/kumora#1115), kept whole so a parser fix
-- can read them all again. A reply is never changed or removed; the triggers
-- below refuse both. Parsed corporate actions name their reply by `id`.
CREATE TABLE corporate_action_reply (
  id INTEGER PRIMARY KEY,
  -- Stockbit's route: /corpaction/<type>.
  type TEXT NOT NULL CHECK (type IN ('stocksplit', 'reversesplit', 'rightissue')),
  -- The calendar year asked for; NULL for the list without one, which covers
  -- about the past year and the dates to come.
  year INTEGER,
  -- An ISO instant: when the relay received the reply. With `type` and
  -- `year` it names the reply, so the same envelope sent again is kept once.
  received_at TEXT NOT NULL,
  -- The raw response body.
  body TEXT NOT NULL
);

CREATE INDEX corporate_action_reply_by_type ON corporate_action_reply (type, received_at);

CREATE TRIGGER corporate_action_reply_kept_unchanged
BEFORE UPDATE ON corporate_action_reply
BEGIN
  SELECT RAISE(ABORT, 'a kept corporate-action reply is never changed');
END;

CREATE TRIGGER corporate_action_reply_kept_for_good
BEFORE DELETE ON corporate_action_reply
BEGIN
  SELECT RAISE(ABORT, 'a kept corporate-action reply is never removed');
END;
