# The whole busy day runs outside vp run check and CI

The whole busy day records for about 280 s in workerd, so it is a Vitest project of its own that `vp run --filter dashboard test:whole-day` runs, left out of `vp run check` and CI. A change to what a day writes or stores runs it, and its PR reports the figures.

Only that script's run has the project (`RUN_WHOLE_DAY` in its environment). While every run had it, a plain `vitest run`, or one of a folder such as `tests/server`, took the whole day along: 23 agent runs did between 19 November and 28 December 2026, and 12 of them hit their shell's time limit.

Sites:

- `apps/dashboard/vitest.config.ts`

Source: apinrdw/kumora#555
