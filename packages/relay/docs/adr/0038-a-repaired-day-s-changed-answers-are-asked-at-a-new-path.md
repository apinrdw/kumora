# A repaired day's changed answers are asked at a new path

Seventeen recorded days between 12 November and 11 December 2026 stored negotiated and cash trades as regular, and their files in R2 were corrected later. A browser keeps a recorded day's answer for a year by its whole URL, so one that had opened such a day would have gone on showing the old figures. The paths of the four answers the repair changed (trades, candles, sweeps and sweep brokers) therefore carry the repair's number, `r=1`, on those days alone. Every other day and answer keeps its path, so nothing else is fetched again. The number is ignored when read, so an older build's tab still loads.

The page can only ask the new paths once the files are corrected: an answer cached at `r=1` before the repair would be kept for a year too. A later repair of more days adds them to the list; a second repair of the same day needs a higher number.

Sites:

- `packages/relay/src/recorded-day.ts`

Source: apinrdw/kumora#1223
