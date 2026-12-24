// A Node worker thread that reads the attachment it is given as the parse run
// does, its text and then the forms' rules, and posts what it found or why it
// can't be read. It runs in plain Node, outside Vitest's aliases, as
// ../holdings/register-report-worker.ts does.
import "../holdings/src-alias.ts"

import { parentPort, workerData } from "node:worker_threads"

import { Effect, Option } from "effect"

const { attachmentText } =
  await import("../../../src/server/ownership-changes/attachment-text.ts")
const { formReports } =
  await import("../../../src/server/ownership-changes/forms.ts")

Effect.runFork(
  Effect.gen(function* () {
    const text = yield* attachmentText(
      (workerData as { readonly bytes: Uint8Array }).bytes
    )
    if (text === undefined) return "No text"
    const form = yield* formReports(text)
    return `${text.lines.length} lines, ${Option.isSome(form) ? "a form" : "another layout"}`
  }).pipe(
    Effect.catch((error) => Effect.succeed(error.message)),
    Effect.tap((message) => Effect.sync(() => parentPort?.postMessage(message)))
  )
)
