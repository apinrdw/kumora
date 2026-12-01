// What a screen reader hears of runs that a page follows: each one's end.
import { Effect } from "effect"
import { useState } from "react"

import { type DayLogRun, dayLogKey } from "@/lib/day-log"

type EndingRun = Pick<DayLogRun, "kind" | "id" | "name" | "outcome" | "result">

// The `runs` that have ended, and had not in `before`: one that started since
// among them.
const endedSince = Effect.fnUntraced(function* (
  before: ReadonlyArray<EndingRun>,
  runs: ReadonlyArray<EndingRun>
) {
  const known = new Set(
    yield* Effect.forEach(
      before.filter(({ outcome }) => outcome !== "running"),
      dayLogKey
    )
  )
  return yield* Effect.filter(runs, (run) =>
    Effect.map(
      dayLogKey(run),
      (key) => run.outcome !== "running" && !known.has(key)
    )
  )
})

/** Announces politely, once, each of `runs` that ends while the page shows. */
export function RunEnds({ runs }: { runs: ReadonlyArray<EndingRun> }) {
  const [seen, setSeen] = useState(runs)
  const [said, setSaid] = useState({ times: 0, text: "" })
  if (seen !== runs) {
    setSeen(runs)
    const ended = Effect.runSync(endedSince(seen, runs))
    if (ended.length > 0)
      setSaid({
        times: said.times + 1,
        text: ended
          .map(
            ({ name, outcome, result }) =>
              `${name} ended, ${outcome}: ${result}.`
          )
          .join(" "),
      })
  }
  return (
    <p role="status" className="sr-only">
      {/* A new element each time, so the same words are announced again. */}
      {said.times > 0 && <span key={said.times}>{said.text}</span>}
    </p>
  )
}
