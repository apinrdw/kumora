// A Worker whose requests share a promise, as TanStack Router's page loads do
// (shared-promise.workerd.test.ts bundles it by path).
import { Effect } from "effect"

let shared = Effect.runPromise(Effect.succeed("not started"))

// Starts the shared promise `times` over, as `lazyRouteComponent` does with a
// page's import. The loop is in here so that `/warm` makes V8 optimize this
// function, which `/start` then runs, and not a copy inlined into its caller.
const load = (source: Promise<unknown>, times: number) => {
  for (let time = 0; time < times; time++) shared = source.then(() => "loaded")
  return shared
}

const ROUTES: Record<string, () => Promise<string>> = {
  "/warm": () => {
    const source = Effect.runPromise(Effect.void)
    for (let call = 0; call < 200; call++) void load(source, 1000)
    return shared
  },
  "/start": () => load(Effect.runPromise(Effect.sleep("500 millis")), 1),
  "/join": () => shared,
}

export default {
  fetch: (request: Request) => {
    const route = ROUTES[new URL(request.url).pathname]
    return route === undefined
      ? new Response("no such route", { status: 404 })
      : route().then((answer) => new Response(answer))
  },
}
