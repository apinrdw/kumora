# The Worker is typechecked without Node's types

The Worker gets `node:zlib` and `node:crypto` from the `nodejs_compat` flag, which provides only part of Node. So the dashboard's Worker and app code is typechecked in a program of its own, `src/tsconfig.json`, whose types are `vite/client` and `@cloudflare/workers-types` and never `@types/node`. Each `node:*` function the Worker calls is declared by hand in one ambient file, with only the options it passes. A call to anything else fails `vp check` with a type error, instead of reaching a deploy that doesn't have it.

Until apinrdw/kumora#885 one tsconfig covered the Worker beside `vite.config.ts`. Vite's declarations reference Node's types, so `@types/node` reached every file, and the hand declarations merged with Node's and narrowed nothing. Lint's restricted imports caught only the modules they name. The Node side (the Vite, Vitest and Alchemy configs, billing, scripts and benches) keeps the root `tsconfig.json` and names `node` in its types. `alchemy.run.ts` is in the Worker program, as it is in the tests', so that `WorkerEnv` keeps the dashboard's bindings. tsrs checks each file against its nearest tsconfig (ADR 0023 at the repo root), so `alchemy.run.ts` and the deploy code it imports are still checked with Node's types. A new `node:*` call adds its declaration, and a new Node-side folder outside `src` needs nothing.

Sites:

- `apps/dashboard/src/tsconfig.json`
- `apps/dashboard/src/server/node-modules.d.ts`

Source: apinrdw/kumora#885
