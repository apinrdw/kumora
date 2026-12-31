# A cold move takes one bounded step per alarm

Moving a day to R2 takes one bounded step per alarm, well under the alarm's 30 s of CPU: 250 codes' views (1,000 answers), 50 tape segments (500,000 trades), 20 codes' books or 100 Order queue levels' snapshots, stopping after the level that brings a run to 20,000 orders, a full level's (a day with none skips that step). The busy day moves in 9 runs of about 1.5 s each, reading 385 K rows and writing 19 (`row-budgets.workerd.test.ts`).

A step writes its code views 8 at a time (apinrdw/kumora#1042). A put to R2 from the day's object takes about 0.7 s, so one at a time kept each move awake for 4–5 hours: 2026-12-04's 14,156 objects took 10:15–14:26 UTC. Each view in flight holds its JSON and its gzipped body until its put ends, and 8 views span at most three codes. The largest view built whole that Production has recorded is PRDL's Sweeps on 2026-07-16, at 0.64 MB gzipped. Its SweepBrokers view, at 2.83 MB gzipped, streams. So 8 in flight stay far below the 128 MB isolate. The tape, the books and the Order queues stay one write at a time: each body is packed whole in memory, and together they were under 150 of that day's objects. A refused write fails the whole step, so the step's progress is never saved past an unwritten object, and its retry puts only the objects the bucket still lacks (ADR 0188).

The views in flight at once share one sweep brokers build. A day whose last trades came after its codes still needs that build (ADR 0101), and its first `SweepBrokers` view runs it. While the writes ran one at a time, one build ran. From 2026-12-21 each of the 8 views in flight started its own build of the whole day, so 8 whole market minutes were held at once and each minute was worked out up to 8 times. That outgrew the isolate's 128 MB or the alarm's 30 s of CPU, and 27 trading days stayed unmoved on 2026-12-31 (apinrdw/kumora#1466). Now the first view builds and the others wait for it, so a step holds one market minute, and `sweep-brokers-memory.test.ts` keeps it so. One build costs about 6 µs of CPU a trade in Node, so about 10 s for the busiest day's 1,460,000 trades. A build cut off resumes after the last minute it stored.

Sites:

- `apps/dashboard/src/server/market-live/cold-days.ts`
- `apps/dashboard/src/server/market-live/sweep-brokers.ts`

Source: apinrdw/kumora#556
