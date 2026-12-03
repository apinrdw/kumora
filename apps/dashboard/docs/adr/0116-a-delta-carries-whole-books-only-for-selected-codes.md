# A delta carries whole books only for selected codes

Whole books were 86% of a viewer's inflated bytes, and a page reads only its selected code's book. So a delta carries whole books only for codes some viewer selected, as footprints do. Every other changed code goes out as its readings.

Amended by the relay's ADR 0029 (`packages/relay/docs/adr/0029-watched-codes-best-5-levels-ride-every-viewer-message.md`): a code some viewer selected or watches also goes out as its best 5 levels a side.

Sites:

- `apps/dashboard/src/server/market-live/trading-day.ts`

Source: apinrdw/kumora#517
