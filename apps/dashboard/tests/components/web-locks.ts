import { Effect } from "effect"

type Holder = {
  readonly stolen: Effect.Effect<void>
  readonly crashed: Effect.Effect<void>
}
type Lock = {
  holder: Holder | undefined
  readonly waiting: Array<Effect.Effect<void>>
}
type Options = { readonly steal?: boolean; readonly signal?: AbortSignal }
type Work = () => PromiseLike<unknown>

// A lock promised to a request, before its grant.
const GRANTING: Holder = { stolen: Effect.void, crashed: Effect.void }

const release = (lock: Lock) =>
  Effect.suspend(() => {
    lock.holder = undefined
    return lock.waiting.shift() ?? Effect.void
  })

const later = (grant: Effect.Effect<void>) =>
  Effect.sync(() => void setTimeout(() => Effect.runSync(grant), 0))

const aborted = (why: string) =>
  Effect.fail(new DOMException(why, "AbortError"))

const requestOn = (lock: Lock, options: Options, work: Work) =>
  Effect.callback<unknown, unknown>((resume) => {
    const grant = Effect.sync(() => {
      let settled = false
      lock.holder = {
        stolen: Effect.sync(() => {
          settled = true
          resume(aborted("Lock stolen"))
        }),
        crashed: Effect.suspend(() => {
          settled = true
          return release(lock)
        }),
      }
      Effect.runFork(
        Effect.tryPromise({ try: work, catch: (error) => error }).pipe(
          Effect.exit,
          Effect.flatMap((exit) => {
            if (settled) return Effect.void
            settled = true
            resume(exit)
            return release(lock)
          })
        )
      )
    })
    if (options.steal === true) {
      if (lock.holder !== undefined) Effect.runSync(lock.holder.stolen)
      lock.holder = GRANTING
      return Effect.runSync(later(grant))
    }
    options.signal?.addEventListener("abort", () => {
      const index = lock.waiting.indexOf(grant)
      if (index === -1) return
      lock.waiting.splice(index, 1)
      resume(aborted("Aborted"))
    })
    if (lock.holder === undefined) {
      lock.holder = GRANTING
      Effect.runSync(later(grant))
    } else lock.waiting.push(grant)
  })

// The browser's Web Locks, shared by every tab: per name, one holder, a
// queue, and a steal that hands the lock over. As in a browser, a request
// is granted on a later task, so a page can unmount before its grant.
// `crash` is the holder's tab dying: the browser frees its locks and the page
// is told nothing.
export const makeLocks = Effect.sync(() => {
  const named = new Map<string, Lock>()
  const lockOf = (name: string) =>
    Effect.sync(() => {
      const lock = named.get(name) ?? { holder: undefined, waiting: [] }
      named.set(name, lock)
      return lock
    })
  return {
    // As `navigator.locks.request`, with or without options.
    request: (name: string, ...rest: [Work] | [Options, Work]) => {
      const [options, work] = rest.length === 1 ? [{}, rest[0]] : rest
      return Effect.runPromise(
        Effect.flatMap(lockOf(name), (lock) => requestOn(lock, options, work))
      )
    },
    crash: Effect.suspend(() =>
      Effect.forEach(
        [...named.values()],
        (lock) => lock.holder?.crashed ?? Effect.void,
        { discard: true }
      )
    ),
  }
})
