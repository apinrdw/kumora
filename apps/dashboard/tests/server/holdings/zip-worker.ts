// A Worker that reads the first entry of the zip it is sent, and answers with
// its length or why it was refused (zip.workerd.test.ts bundles it by path).
import { Effect } from "effect"

import { entryText, zipEntries } from "@/server/holdings/zip"

const read = Effect.fnUntraced(function* (request: Request) {
  const bytes = new Uint8Array(
    yield* Effect.promise(() => request.arrayBuffer())
  )
  const entries = yield* zipEntries(bytes)
  const [name = ""] = entries.keys()
  return (yield* entryText(bytes, entries, name)).length
})

export default {
  fetch: (request: Request) =>
    Effect.runPromise(
      Effect.match(read(request), {
        onSuccess: (length) => new Response(`${length}`),
        onFailure: ({ message }) => new Response(message),
      })
    ),
}
