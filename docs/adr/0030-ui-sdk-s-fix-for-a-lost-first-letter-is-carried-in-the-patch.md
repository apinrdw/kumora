# ui-sdk's fix for a lost first letter is carried in the patch

The Watchlist filter on Market Ocean is the dashboard's one field in a ui-sdk input group, which its clear button needs. ui-sdk 0.1.0-beta.17 listens for typing twice on the field itself, and the group's listener runs first. The browser lets React draw between two listeners, and with one update React draws every other that waits. So when the page had an update waiting, React wrote the field's old value back before the field had heard the new one, and the first letter typed was gone, or the last one deleted was back (apinrdw/kumora#1229). The patch of ADR-0029 also carries the fix that ui-sdk made in 0.1.0-beta.25, word for word: the group hears the typing as it bubbles, after the field. Moving to that version instead would have brought in six releases for one field, and a clear button of our own would have given up ui-sdk's.

An update to 0.1.0-beta.25 or later drops this part of the patch. An update to an older version makes it again, in `dist/components/input/input.js`, by the steps in ADR-0029.

Sites:

- `apps/e2e/tests/market-ocean-watchlist.spec.ts`
- `pnpm-workspace.yaml`

Source: apinrdw/kumora#1229
