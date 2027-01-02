# workerd is held above Alchemy's pin until Alchemy passes it

Long local e2e runs now and then answered 500 to a page's first load, with "your Worker's code had hung" in the log. workerd marks each promise with the request that made it, and a request that waits on another's promise stays alive by that mark. In every version tried from 1.20261026.1 to 1.20261124.2, a promise made by code V8 had optimized carries no mark. TanStack Router keeps one load per page for all requests, so two first loads at once share it: after hundreds of page loads the code that starts it is optimized, and the second request is cancelled while it waits. 1.20261125.1 is the first version without the fault (bisected, 1 and 2 January 2027).

Alchemy pins `workerd` exactly: 1.20261026.1 in the beta.85 we use and 1.20261117.1 in beta.88, its latest. So a pnpm override names 1.20261125.1, the smallest step past the fault, and the dashboard's own `workerd` for its tests names the same. Three other ways were refused. A retry or a longer timeout in the e2e suite would hide the 500. The `no_handle_cross_request_promise_resolution` flag would change how the dev server treats every request. A patch of the router would leave any other shared promise open to the same fault.

The override reaches only what runs on our machines and in CI: the dev server, the Test stage and the workerd tests. Cloudflare runs its own workerd on a deployed stage, whatever the lockfile says. There a page's code is part of the Worker, so its load is over before another request can join it: the production build never hung in the old workerd, and did only once each load was held back 200 ms.

When the catalog's Alchemy pins 1.20261125.1 or later, remove the override, set the dashboard's `workerd` in `apps/dashboard/package.json` to Alchemy's pin and mark this ADR deprecated. Left in place, the override would hold workerd back. `apps/dashboard/tests/server/shared-promise.workerd.test.ts` fails on a workerd with the fault, so it stays.

Sites:

- `pnpm-workspace.yaml`
- `apps/dashboard/tests/server/shared-promise.workerd.test.ts`

Source: apinrdw/kumora#1366
