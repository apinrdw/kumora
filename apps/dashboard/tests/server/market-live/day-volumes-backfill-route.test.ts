// The day volumes backfill route's gate: the handler seam's real Better Auth
// reads the session, over a recorded days bucket in memory that holds no
// cold day. The backfill itself is in cold-day.test.ts.
import { assert, describe, it } from "@effect/vitest"
import { WorkerEnv } from "@workspace/server"
import { Effect, Layer, Option } from "effect"

import { dayVolumesBackfillRoute } from "@/server/market-live/day-volumes-backfill"

import {
  ADMIN_EMAIL,
  cookiesFrom,
  linkIn,
  seam,
  send,
  signUp,
} from "../auth/seam.ts"
import { memoryDayBucket } from "./memory-day-bucket"

const PATH = "/api/admin/day-volumes/2026-11-27"

const setup = Effect.fnUntraced(function* () {
  const { layer, mails } = seam()
  const days = memoryDayBucket()
  const env = Layer.succeed(WorkerEnv)({
    DAYS_BUCKET: days.bucket,
  } as unknown as WorkerEnv["Service"])
  const layers = Layer.merge(layer, env)
  const call = (
    path: string,
    headers: Record<string, string> = {},
    method = "POST"
  ) =>
    Effect.flatMap(
      dayVolumesBackfillRoute(
        new Request(`https://kumora.test${path}`, { method, headers })
      ),
      (route) => Option.getOrThrow(route)
    ).pipe(Effect.provide(layers))
  const signedIn = (email: string) =>
    Effect.gen(function* () {
      yield* signUp(email)
      return cookiesFrom(yield* send(linkIn(mails.at(-1))))
    }).pipe(Effect.provide(layer))
  return { days, call, signedIn }
})

describe("the day volumes backfill route", () => {
  it.effect("signed out answers 401, and reads no bucket", () =>
    Effect.gen(function* () {
      const { days, call } = yield* setup()
      const response = yield* call(PATH)
      assert.strictEqual(response.status, 401)
      assert.strictEqual(
        response.headers.get("Cache-Control"),
        "private, no-store"
      )
      assert.deepStrictEqual(days.reads, [])
    })
  )

  it.effect("a member's session answers 403, and reads no bucket", () =>
    Effect.gen(function* () {
      const { days, call, signedIn } = yield* setup()
      const cookie = yield* signedIn("ayu@example.com")
      assert.strictEqual((yield* call(PATH, { cookie })).status, 403)
      assert.deepStrictEqual(days.reads, [])
    })
  )

  it.effect(
    "an admin's POST for a day not cold answers 409 and stores nothing",
    () =>
      Effect.gen(function* () {
        const { days, call, signedIn } = yield* setup()
        const cookie = yield* signedIn(ADMIN_EMAIL)
        const response = yield* call(PATH, { cookie })
        assert.strictEqual(response.status, 409)
        assert.strictEqual(
          response.headers.get("Cache-Control"),
          "private, no-store"
        )
        assert.deepStrictEqual(yield* Effect.promise(() => response.json()), {
          day: "2026-11-27",
          done: "NotCold",
        })
        assert.strictEqual(days.objects.size, 0)
      })
  )

  it.effect(
    "an admin's bad date answers 400 and a GET 405, reading no bucket",
    () =>
      Effect.gen(function* () {
        const { days, call, signedIn } = yield* setup()
        const cookie = yield* signedIn(ADMIN_EMAIL)
        assert.strictEqual(
          (yield* call("/api/admin/day-volumes/2026-13-01", { cookie })).status,
          400
        )
        assert.strictEqual((yield* call(PATH, { cookie }, "GET")).status, 405)
        assert.deepStrictEqual(days.reads, [])
      })
  )

  it.effect("answers no other path", () =>
    Effect.gen(function* () {
      const route = yield* dayVolumesBackfillRoute(
        new Request("https://kumora.test/api/admin/day-volumesx/2026-11-27")
      )
      assert.isTrue(Option.isNone(route))
    })
  )
})
