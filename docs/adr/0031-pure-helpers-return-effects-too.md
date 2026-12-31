# Pure helpers return Effects too

Every function that is not a React component returns an Effect, a helper that only computes a value included. The owner settled it while charting the migration (#98), and its spec (#113) gives the reason for the rule as a whole: Kumora was half in Effect, so a developer or agent moving between workspaces switched error models, test runners and idioms, and nothing stopped new code from drifting back. None of the three issues gives a reason of its own for including pure helpers; they are in because the rule says every function. What they do record is the cost: a prototype (#102) found that running a formatter as an Effect in render added nothing measurable, so a component may call a pure helper with `Effect.runSync`.

The exceptions are in `CODING_STANDARDS.md`, under "Effect outside the server". One of them was decided in #803: what a map canvas runs each frame may stay plain with no timing comment, after the reviews of three specs each found such code breaking the rule and most fixes only added that comment. It left lint as it was: `kumora/effect-functions` holds the rule in root `scripts/`; in the apps and packages, review holds it.

A loop is where the cost shows, since an Effect for each item is paid once per trade: in `tallyChunk` (`apps/dashboard/src/server/market-live/broker-codes.ts`) a status pass took about 940 ms that way and takes about 17 ms as one plain loop (#1292). So a loop over trades, chunks or rows computes each item in plain code, and the Effect goes around the loop. Spec #1236 looked at the rule again and kept it.

Sites:

- `vite.config.ts`

Source: apinrdw/kumora#98, apinrdw/kumora#113, apinrdw/kumora#803
