import { clientRuntime } from "@workspace/client"
import { Effect, Predicate } from "effect"
import type { AnyRouter } from "@tanstack/react-router"

// The parts of a route the router loads from files of their own.
const PARTS = ["component", "notFoundComponent"] as const
// The parts that ask the server for something first.
const READS = ["beforeLoad", "loader"] as const

/**
 * Keeps the page on screen when the next one can't load, since a Release
 * removed its file, until the document has loaded again.
 *
 * The router's lazy component reloads the document for it, once per file, but
 * as it renders: the page before is gone by then, and its next render shows
 * the file's error until the reload lands. So it is asked here, while the
 * router still waits for the file, and the router then waits for the reload
 * instead. A file still missing after that shows the error.
 *
 * The reload also cuts off the requests the next page's routes still wait for,
 * such as the sign-in gate's for a click whose hover found the file gone. The
 * router waits for the reload there too, or it would show their error.
 */
export const holdPageForReload = Effect.fnUntraced(function* (
  router: AnyRouter
) {
  // On the server the routes outlive a request's router, and nothing reloads.
  if (router.isServer) return
  let reloading = false
  for (const route of Object.values(router.routesById)) {
    for (const part of READS) {
      const read: unknown = route.options[part]
      if (!Predicate.isFunction(read)) continue
      route.options[part] = (context: unknown) => {
        const answer: unknown = read(context)
        if (!Predicate.isPromiseLike(answer)) return answer
        return clientRuntime.runPromise(
          Effect.tryPromise({
            try: () => answer,
            catch: (cause) => cause,
          }).pipe(
            Effect.catch((cause) =>
              reloading ? Effect.never : Effect.fail(cause)
            )
          )
        )
      }
    }
    for (const part of PARTS) {
      const component = route.options[part]
      const load = component?.preload
      if (load === undefined) continue
      const held = Effect.gen(function* () {
        yield* Effect.promise(load)
        // Pointing at a link loads its page's file too. That reloads nothing:
        // a click asks for the file again.
        const [next] = router.getMatchedRoutes(router.latestLocation.pathname)
        if (!next.includes(route)) return
        // Called as React calls it, it throws a promise when it asked for the
        // reload, and the file's error when it did so before.
        yield* Effect.try({
          try: () => component({}),
          catch: (thrown) => thrown,
        }).pipe(
          Effect.catch((thrown) => {
            reloading ||= Predicate.isPromiseLike(thrown)
            return reloading ? Effect.never : Effect.fail(thrown)
          })
        )
      })
      component.preload = () => clientRuntime.runPromise(held)
    }
  }
})
