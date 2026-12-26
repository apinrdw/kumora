// A Node worker thread that reads the attachment it is given as the parse run
// does, its text and then the forms' rules, and posts what it found or why it
// can't be read. Vite bundles it, as it does
// ../holdings/parse-worker.ts.
import { parentPort, workerData } from "node:worker_threads"

import { Effect, Option } from "effect"

import { attachmentText } from "@/server/ownership-changes/attachment-text"
import { formReports } from "@/server/ownership-changes/forms"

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
