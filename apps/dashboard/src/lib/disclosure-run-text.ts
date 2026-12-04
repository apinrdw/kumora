// What the Disclosures page's run log (disclosure-run-log.ts) and recent days
// (disclosure-recent-days.ts) both say of a day's runs.
import { Effect } from "effect"

import { count, plain } from "@/lib/format"
import type { DisclosureRunSummary } from "@/server/disclosures/run-result"

/** 1 version, 1,204 attachments */
export const figure = Effect.fnUntraced(function* (
  n: number,
  one: string,
  many: string
) {
  return `${yield* plain(n)} ${n === 1 ? one : many}`
})

/** `64 runs, 2 failed, 1 running`, the runs followed by `did` when given. */
export const runsText = Effect.fnUntraced(function* (
  runs: ReadonlyArray<Pick<DisclosureRunSummary, "outcome">>,
  did = ""
) {
  const ended = (outcome: DisclosureRunSummary["outcome"]) =>
    runs.filter((run) => run.outcome === outcome).length
  const failed = ended("failed")
  const running = ended("running")
  return [
    `${yield* count(runs.length, "run", "runs")}${did}`,
    ...(failed === 0 ? [] : [`${failed} failed`]),
    ...(running === 0 ? [] : [`${running} running`]),
  ].join(", ")
})
