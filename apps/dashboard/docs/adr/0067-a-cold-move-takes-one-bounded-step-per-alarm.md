# A cold move takes one bounded step per alarm

Moving a day to R2 takes one bounded step per alarm, well under the alarm's 30 s of CPU: 250 codes' views (1,000 answers), 50 tape segments (500,000 trades), 20 codes' books or 100 Order queue levels' snapshots, stopping after the level that brings a run to 20,000 orders, a full level's (a day with none skips that step). The busy day moves in 9 runs of about 1.5 s each, reading 385 K rows and writing 19 (`row-budgets.workerd.test.ts`).

A step writes its code views 8 at a time (apinrdw/kumora#1042). A put to R2 from the day's object takes about 0.7 s, so one at a time kept each move awake for 4–5 hours: 2026-12-04's 14,156 objects took 10:15–14:26 UTC. Each view in flight holds its JSON and its gzipped body until its put ends, and 8 views span at most three codes. The largest view built whole that Production has recorded is PRDL's Sweeps on 2026-07-16, at 0.64 MB gzipped. Its SweepBrokers view, at 2.83 MB gzipped, streams. So 8 in flight stay far below the 128 MB isolate. The tape, the books and the Order queues stay one write at a time: each body is packed whole in memory, and together they were under 150 of that day's objects. A refused write fails the whole step, so the step's progress is never saved past an unwritten object, and its retry puts only the objects the bucket still lacks (ADR 0188).

Sites:

- `apps/dashboard/src/server/market-live/cold-days.ts`

Source: apinrdw/kumora#556
