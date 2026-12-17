// The held order numbers route in the Worker entry:
// `/api/admin/order-numbers/<date>?after=<n>&limit=<n>`, ahead of TanStack
// Start. An admin's research script reads a day's held order numbers a page
// at a time; the day's trading-day Durable Object answers each page.
// Decision: held order numbers are read by admins only, uncached, from a hot day
// (apps/dashboard/docs/adr/0141-held-order-numbers-are-read-by-admins-only.md)
import { WibDate } from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { Effect, Option, Schema } from "effect"

import { adminGate, methodRefused, refused } from "./admin-gate.ts"
import { ObjectPath } from "./routes.ts"

const PREFIX = "/api/admin/order-numbers/"

const decodeDate = Schema.decodeUnknownOption(WibDate)

// A new request, so no header the client sent, its cookie included,
// reaches the object; only the query goes on, which the object checks.
const toTradingDay = Effect.fnUntraced(function* (
  day: WibDate,
  search: string
) {
  const object = (yield* WorkerEnv).TRADING_DAY.getByName(day)
  const request = new Request(
    new URL(
      `${ObjectPath.orderNumbers}${search}`,
      "https://trading-day.invalid"
    )
  )
  return yield* Effect.promise((): Promise<Response> => object.fetch(request))
})

const answer = Effect.fnUntraced(function* (request: Request, url: URL) {
  if (request.method !== "GET") return yield* methodRefused("GET")
  const denied = yield* adminGate(request, "admin.read-order-numbers")
  if (Option.isSome(denied)) return denied.value
  const day = decodeDate(url.pathname.slice(PREFIX.length))
  if (Option.isNone(day))
    return yield* refused(400, "BadRequest", "No such day")
  return yield* toTradingDay(day.value, url.search)
})

// The route for a held order numbers path, or none for any other.
export const orderNumbersRoute = (request: Request) =>
  Effect.sync(() => {
    const url = new URL(request.url)
    return url.pathname.startsWith(PREFIX)
      ? Option.some(answer(request, url))
      : Option.none()
  })
