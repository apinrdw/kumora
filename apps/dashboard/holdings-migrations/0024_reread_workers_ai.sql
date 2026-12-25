-- Forgets the ownership changes Workers AI read before its share figures were
-- held to its file's text (ticket apinrdw/kumora#1160), rows and reads, so
-- the next parse runs read them again under that check. The parser version
-- stays: a new one would read every change again, the forms the rules read,
-- which the check doesn't touch, among them. A read that cost something is
-- Workers AI's, the rules' cost nothing. One that failed gave no figures to
-- check, so it stays.
-- Decision: ownership changes are read by rules, other layouts by Workers AI
-- (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)

DELETE FROM ownership_change_transaction
WHERE disclosure_key IN (
  SELECT disclosure_key FROM ownership_change_read
  WHERE outcome = 'parsed' AND cost_ticks > 0
);

DELETE FROM ownership_change_holder
WHERE disclosure_key IN (
  SELECT disclosure_key FROM ownership_change_read
  WHERE outcome = 'parsed' AND cost_ticks > 0
);

DELETE FROM ownership_change
WHERE disclosure_key IN (
  SELECT disclosure_key FROM ownership_change_read
  WHERE outcome = 'parsed' AND cost_ticks > 0
);

DELETE FROM ownership_change_read
WHERE outcome = 'parsed' AND cost_ticks > 0;
