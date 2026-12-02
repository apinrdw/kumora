# The Worker is typechecked without Node's types

The Worker gets `node:zlib` and `node:crypto` from the `nodejs_compat` flag, which provides only part of Node. So the dashboard's Worker and app code, everything under `src`, is typechecked by `src/tsconfig.json` without `@types/node`, and each `node:*` function it calls is declared by hand in one ambient file with only the options it passes. A call to anything else fails `vp check` instead of reaching a deploy that lacks it. One tsconfig used to cover `src` beside `vite.config.ts`, whose Vite declarations bring in Node's types, so the hand declarations narrowed nothing (apinrdw/kumora#885). Everything else in the app keeps the root `tsconfig.json`, which names `node`. That includes the row budgets' own Worker in `billing/`, which is never deployed.

`src/tsconfig.json` includes `alchemy.run.ts`, as the tests' tsconfig does, so that `WorkerEnv` keeps the dashboard's bindings. That brings the stack and `@workspace/deploy` into the program. tsrs reports each file against its nearest tsconfig (ADR 0023 at the repo root), and so do editors, so those files are still checked with Node's types. A bare `tsc -p src/tsconfig.json` reports their Node calls as errors, and nothing runs it.

Sites:

- `apps/dashboard/src/tsconfig.json`
- `apps/dashboard/src/server/nodejs-compat.d.ts`

Source: apinrdw/kumora#885
