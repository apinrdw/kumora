// The recorded days bucket (cold-days.ts) in memory: `objects` holds each
// key's stored bytes, and a key in `refused` fails its put, as R2 down.
// `reads` lists each get, in order: its key and, for a range read, the range;
// `puts` lists each key a put stored, in order.
// A listing pages `page` keys at a time, as R2 pages its 1,000.
import { gunzipSync } from "node:zlib"

import { Effect } from "effect"

import type { ListedDayBucket } from "@/server/market-live/day-volumes-backfill"

export const memoryDayBucket = (page = 1000) => {
  const objects = new Map<string, Uint8Array<ArrayBuffer>>()
  const refused = new Set<string>()
  const reads: Array<string> = []
  const puts: Array<string> = []
  const bucket: ListedDayBucket = {
    put: (key, body) =>
      Effect.runPromise(
        refused.has(key)
          ? Effect.die(new Error("R2 is unavailable"))
          : Effect.sync(() => {
              puts.push(key)
              objects.set(
                key,
                typeof body === "string"
                  ? new TextEncoder().encode(body)
                  : body.slice()
              )
            })
      ),
    head: (key) =>
      Effect.runPromise(
        Effect.sync(() => {
          const stored = objects.get(key)
          return stored === undefined ? null : { size: stored.length }
        })
      ),
    // A range past the object's end is cut to it, as R2 does.
    get: (key, options) =>
      Effect.runPromise(
        Effect.sync(() => {
          const range = options?.range
          reads.push(
            range === undefined ? key : `${key} ${range.offset}+${range.length}`
          )
          const stored = objects.get(key)
          if (stored === undefined) return null
          return {
            body: new Response(
              range === undefined
                ? stored
                : stored.slice(range.offset, range.offset + range.length)
            ).body!,
          }
        })
      ),
    list: ({ prefix, cursor }) =>
      Effect.runPromise(
        Effect.sync(() => {
          const keys = [...objects.keys()]
            .filter((key) => key.startsWith(prefix))
            .sort()
          const from = cursor === undefined ? 0 : Number(cursor)
          const next = from + page
          return {
            objects: keys.slice(from, next).map((key) => ({ key })),
            truncated: next < keys.length,
            ...(next < keys.length ? { cursor: String(next) } : {}),
          }
        })
      ),
  }
  // A key's stored text, gunzipped when `gzipped`.
  const text = (key: string, gzipped = false) => {
    const stored = objects.get(key)
    if (stored === undefined) return undefined
    return new TextDecoder().decode(gzipped ? gunzipSync(stored) : stored)
  }
  return { bucket, objects, refused, reads, puts, text }
}
