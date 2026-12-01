# The Worker learns its stage kind from its stack

The Shareholding archive page shows scheduled runs and missed runs on Production only, the one stage whose schedule starts runs (ADR-0007), so its Worker has to know which stage it is. The stack binds `STAGE_KIND`, the Stage's kind, on every stage. The Worker doesn't guess it from its hostname or from which secrets it holds: those move for reasons of their own, and a wrong guess hides Production's missed runs or reports runs no schedule was meant to start.

Only the server reads it, and a page receives what it decides, never the kind. One function (`runsSourceCrons`) says which kinds run the schedule: the stack sets the crons by it and the Worker judges them by it, so the two can't disagree.

Sites:

- `apps/dashboard/alchemy.run.ts`
- `apps/dashboard/src/server/stage.ts`

Source: apinrdw/kumora#831
