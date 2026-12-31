# Coding standards

Read during review, not implementation. Each rule is a judgement call a reviewer applies to the diff; mechanical rules live in the checks CI runs (`.github/workflows/ci.yml`), and a rule moves there once it can be written as one.

## Shell in package scripts

A pipe in an npm script hides the producer's failure, because `sh` has no `pipefail`. CI fails on a pipe fed by a command outside the allowlist that `scripts/package-scripts.repo.test.mts` defines. The reviewer's part is the remaining shape: a script that writes to a file or to a remote (`> file`, `secret bulk`, `deploy`) must stop before the write when the step that produced its input failed. The spec can be wrong here too; a prescribed line is still reviewed.

## One definition per shared value

A value that two files must agree on (a hash length, a route path, a header name, a key name) has one definition. The second file imports it, or, when the two cannot share a module (a Worker route and a Node script), each names the other in a comment at the definition so a change to one finds the other.

The same holds for prose about behaviour. A doc, skill note or brief that needs how some code behaves (when it keeps a value, what it skips, which case it fails on) names the file that does it and leaves the how to that file's comment. A doc that restates the behaviour goes false with the code's next fix, and PR #194's review spent three rounds on six such copies.

## Glossary terms are types

A parameter or field that holds a glossary term (an Environment, a Preview) carries a union or branded type from that term's definition, never a bare `string` narrowed by `includes`. Parse external input (argv, JSON, env) into the type at the boundary and trust it inside.

## Bounded memory on a Worker

Code on a Worker whose memory grows with stored or uploaded data (an uploaded file, a whole table, a list built from stored rows) has a bound that holds at the largest accepted size, and a test at that size, with the data as concentrated as it can be (one stock, one broker, one day). A size check after the body is read is no bound, and neither is a limit on a compressed file's bytes: it leaves what they decode to unbounded, so the bound counts the decoded characters, runs or rows. Spec #1099's review passed a PDF reader for its byte limit, and an accepted 18 KB PDF then took 151 MB. Three separate review rounds of spec #133 found this class, and spec #244's status endpoint built 750,000 ranges from one day's stored trades. Spec #1177's test spread 1.5 million trades over 900 stocks and passed, and one dominant stock then took 242 MiB.

## Readers of outside documents

Code that reads figures from a file someone else writes (an IDX form, a KSEI report, a model's answer about one) fails on a value it can't read, or hands the document to the next reader. Null, false, 0 and an empty list each mean the document says so: a missing label is not a blank value, an unlisted word is not "no", and an unknown quantity makes a check on it unknown rather than counting as 0. The reviewer goes through the fields one by one and asks what an unexpected value becomes. Eight of the 17 findings in spec #1099's nine Codex rounds were this class, one field at a time, until every field went through `stated` or `required` (`apps/dashboard/src/server/ownership-changes/forms.ts`).

## Cloudflare Workflow steps

A Workflow step is retried whole, replayed from its stored result, and cut off by Cloudflare's limits. Spec #303's Codex rounds found four bugs in this class and spec #327's found a sixth, each only at review. A step holds to these at the largest input the run accepts:

- **A retry decides as the first attempt did.** What a step decides comes from state it did not write itself (the plan, earlier runs' records), so an attempt that finds its own half-written output decides the same (`shareholding/archive-run.ts` counts new versions from earlier records).
- **Its result and name fit.** `localSteps` (`apps/dashboard/tests/server/archive/local-steps.ts`) fails a test whose step result passes `STEP_RESULT_BYTES` or whose name passes `MAX_STEP_NAME_LENGTH`, so a test at the largest accepted input proves the bound. A name built from input (a URL, a filename) is bounded by its type or a digest.
- **Its timeout covers its slowest healthy attempt.** Requests sent in turn, times the remote's slowest healthy answer, plus one stuck request, fit the step's `timeout`; `localSteps` doesn't check time, so the reviewer does the sum (`batchStep` in `ksei/archive-run.ts`).
- **A run blocks the next until its status has ended.** Paused, pausing and waiting runs can still write (`ENDED` in `archive/run-view.ts`).

## State in the extension worker

The relay extension's service worker restarts, its settings change mid-run, and its requests overlap. Spec #244's review found 13 bugs in this class over 13 rounds, and they stopped only when the code took the shapes below.

- **State from settings is one value, replaced whole when the settings change.** Progress, refusals, failure dedup and checkpoints that belong to a target live in that one value (`broker-codes/target-hold.ts`).
- **An async result is judged by what it ran under.** A response is checked against the settings, token or entry the request was sent with, never against whatever is current when it returns.
- **State that must survive a restart is loaded when it is built.** A copy kept in memory starts from storage, as `makePacer`'s `stoppedUntil` does.
- **One writer per `chrome.storage` key.** Two writers that read, change and write one key overwrite each other, so each gets its own key, or the writes are serialized.

## Claims about third-party dashboards

A handoff doc or spec that states what a dashboard shows, offers, or lacks names the date it was observed, in the same sentence or the section's heading. A claim with no date is a guess and is reviewed as one. Prefer a line that can be re-derived (an API call, a CLI command) over one that must be re-observed by hand.

## Server code in Effect

Server functions run as Effect programs through `runServerEffect` in `packages/server`. Three rules lint cannot check:

- **The per-isolate layer does no I/O and cannot fail.** It is built once per isolate, before any request, and workerd pins I/O objects to the request that created them. Pure and config services only; anything that needs I/O is a per-request effect.
- **Only the closed error set crosses to HTTP.** A server function fails with `NotFound`, `BadRequest`, `Forbidden` or `Conflict` to send that status, or with `Unauthorized` to redirect. Every other failure and every defect is logged and answered as a bare 500, so a domain error reaches HTTP only when the code maps it to one of the five.
- **Cloudflare env only through `WorkerEnv`.** Read bindings and secrets from the per-request `WorkerEnv` service, never from a module-level copy. Lint bans `cloudflare:workers` outside the bridge and the Workflow runner, but not a value passed around from them.

## Effect outside the server

Lint bans `async`, `Promise`, `throw`, `process.exit`, `process.env` and `node:fs`/`node:child_process` in each directory under an Effect override in the `lint` block of `vite.config.ts`. These rules are the part lint can't check:

- **Every non-component function returns an Effect**, pure helpers included (`docs/adr/0031-pure-helpers-return-effects-too.md`; lint's `kumora/effect-functions` holds it for root `scripts/`, which has none of the exceptions below but its test helpers, runtime and oxlint plugin), a private helper inside a `.tsx` file too. The exceptions are React components and hooks, callbacks a third-party library or React calls (ui-sdk, Lightweight Charts, an oxlint plugin's `create`, a `useSyncExternalStore` `subscribe`/`getSnapshot`), a function that builds a config object or callback a third party takes as is (Better Auth's `authOptions`), the plain methods of a port that adapts a synchronous third-party API (the `Sql` port over Durable Object SQLite), a closure local to a component, an event handler, an effect hook's body or an Effect generator, or passed inline to an Effect that calls it (an updater handed to `publish`), a Layer and the `make` that builds one (a Layer is the service's constructor, built from Effects and run by the runtime that provides it), and `packages/ui`, which stays shadcn CLI output. A hot-path helper may stay plain when wrapping it costs a measured slowdown: a why-comment on it names the path and its timings with and without Effects (the Stockbit frame reader, the candle arithmetic), and the Effect around its loop stays. A loop over trades, chunks or rows computes each item in plain code inside one Effect (`tallyChunk` in `apps/dashboard/src/server/market-live/broker-codes.ts` gives the timings). What Investor Harbor's or Market Ocean's map canvas runs each frame or pointer event (its painting, easing, physics, gestures and emphasis) may stay plain with no such comment; work outside those (building the graph or its layout, decoding, filters, search) still returns an Effect. An event handler and an effect hook's body are where React hands over to Effect: they run Effects through the client runtime, and so does a helper that is an effect hook's body (it forks through the client runtime or subscribes, and returns the cleanup). Test-only code may use plain functions: fixtures that build a Layer, Stream or literal data, and helpers a test file keeps to itself (an assertion, a lockfile or graph walk). The lint bans still apply to tests.
- **Write `Effect.gen` where `oxc/no-async-await` fires.** Its message is fixed text and can't name the fix. Inside a component or hook, `pipe` the steps, or move the generator to module scope: React Compiler can't compile `yield*` there, which lint reports as "Handle YieldExpression expressions". Only lint runs React Compiler, never a build, so memoize by hand (`useMemo`, `useCallback`, `React.memo`). A reusable function is `Effect.fn("name")` or `Effect.fnUntraced`.
- **`Effect.runSync` only for pure synchronous helpers**, such as a formatter called in render or an alchemy callback that must return a value. Anything that does I/O or can fail runs through a runtime: `runScript` in `scripts/`, `runMain` in `packages/deploy`, the client runtime in the browser (the dashboard's market runtime, `apps/dashboard/src/components/market-runtime.ts`, for a recorded day's GETs), `runServerEffect` on the server, and `runLoader` (`@workspace/server/loader`) in a route loader. A loader runs on both the server and the client, so it uses neither the client runtime nor the bridge, and its Effect needs no services. Better Auth calls the dashboard back with fixed Promise signatures, so its callbacks run through `makeCallbackRunner` (`apps/dashboard/src/server/auth/callbacks.ts`), which maps our HttpErrors to Better Auth's `APIError`, and its hooks through `runHook` (`options.ts`), whose Effects fail with `APIError` directly and need no services. Work a request hands to Cloudflare's `waitUntil`, which takes a Promise and outlives the request's fiber, runs with `Effect.runPromiseWith` on the request's context, as the dashboard's `Mailer` does (`apps/dashboard/src/server/auth/mailer.ts`). Market Ocean's Worker and Durable Object callbacks hand their Effect to `respond` (`apps/dashboard/src/server/market-live/respond.ts`), which turns its failures into HTTP responses. A Cloudflare Workflow's steps run through the Workflow runner (`makeWorkflow` in `@workspace/server/workflow`), which logs a step's failure as the bridge logs a request's.
- **Domain-data props use Schema-derived types and are never decoded.** A prop that carries rows, Day state or freshness is typed with `Schema.Type` of the domain Schema; decode at the boundary that received the data, not in the component. Primitive, DOM and callback props stay plain TypeScript types.
- **Shareable UI state lives in search params, ephemeral state in `useState`/`useReducer`.** Filters, sort, tab and selection are validated with Schema in `validateSearch`; open/closed and input drafts stay local.
- **Live tables use the keyed-store pattern with `React.memo` rows.** The figures live in a keyed store outside React (`@workspace/client`'s code store: one for Day state, one for book figures), and each row is a `React.memo` component that selects its own stock code through `useSyncExternalStore`, so an update re-renders only that row. A table that re-renders on every update, as one sorted by a live figure does, relies on the memo to skip the rows that didn't change; the watchlist's redraw test (`apps/dashboard/tests/components/market-ocean/watchlist-books-redraw.test.tsx`) re-renders the table on every store notification and fails without it. When the route loader has Day state, it is the store's server snapshot; Market Ocean's loader has none, because the watchlist's codes live in the browser. Either way the source never runs during SSR.
