# A day corrected in R2 is asked at a new path

Seventeen recorded days between 12 November and 11 December 2026 stored negotiated and cash trades as regular, and had already moved to R2 when Stockbit's list named their boards. Their files there are corrected once, by hand. A browser keeps a recorded day's answer for a year by its whole URL, so one that had opened such a day would go on showing the old figures. The paths of the four answers a board correction changes (trades, candles, sweeps and sweep brokers) therefore carry the correction's number, `r=1`, on those days alone. Every other day and answer keeps its path, so nothing else is fetched again. The number is ignored when read, so an older build's tab still loads.

The files are corrected before a build with these paths is released: an answer cached at `r=1` from the old files would be kept for a year too. Correcting more days in R2 adds them to the list; correcting one of them again, or putting its old files back, needs a higher number.

Sites:

- `packages/relay/src/recorded-day.ts`

Source: apinrdw/kumora#1223
