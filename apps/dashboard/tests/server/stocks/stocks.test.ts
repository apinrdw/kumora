// Who may open a stock page: every signed-in account.
import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { Unauthorized, WorkerEnv } from "@workspace/server"
import { Effect, Layer } from "effect"

import { DisclosureKey } from "@/server/disclosures/key"
import {
  brokerInventoryView,
  brokerTradesView,
  ownershipChangesView,
  stockListView,
  stockPageView,
} from "@/server/stocks/stocks"

import {
  ADMIN_EMAIL,
  cookiesFrom,
  linkIn,
  post,
  seam,
  send,
} from "../auth/seam.ts"
import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"

const headers = (cookie?: string) =>
  new Headers(cookie === undefined ? {} : { cookie })

const FILED = {
  disclosure: DisclosureKey.make("20261219100000-A"),
  number: 1,
  side: "buy",
  day: WibDate.make("2026-12-15"),
} as const

const stocks = () => {
  const auth = seam()
  return {
    ...auth,
    layer: Layer.mergeAll(
      auth.layer,
      memoryHoldingsDb().layer,
      memoryBrokerTotalsDb().layer,
      memoryArchiveDb().layer,
      // Market Live Waves' clock, unshifted.
      Layer.succeed(WorkerEnv)({} as unknown as WorkerEnv["Service"])
    ),
  }
}

const signedUp = Effect.fnUntraced(function* (
  mails: ReturnType<typeof seam>["mails"],
  email: string
) {
  yield* post("/sign-up/email", {
    email,
    password: "correct horse",
    name: "Ayu",
    callbackURL: "/",
  })
  return cookiesFrom(yield* send(linkIn(mails.at(-1))))
})

describe("the stock page", () => {
  it.effect("sends a visitor with no session to sign-in", () => {
    const { layer } = stocks()
    return Effect.gen(function* () {
      const error = yield* Effect.flip(
        stockPageView(headers(), "BBCA", undefined)
      )
      assert.deepStrictEqual(
        error,
        new Unauthorized({
          redirectTo: "/sign-in?redirect=%2Fstocks%2FBBCA%3Ftab%3Dholdings",
        })
      )
      assert.deepStrictEqual(
        yield* Effect.flip(
          brokerInventoryView(headers(), "BBCA", { range: "3M" })
        ),
        new Unauthorized({
          redirectTo: "/sign-in?redirect=%2Fstocks%2FBBCA",
        })
      )
      assert.deepStrictEqual(
        yield* Effect.flip(brokerTradesView(headers(), "BBCA", FILED)),
        new Unauthorized({
          redirectTo:
            "/sign-in?redirect=%2Fstocks%2FBBCA%3Ftab%3Downership-changes",
        })
      )
      const list = yield* Effect.flip(stockListView(headers(), "/stocks/BBCA"))
      assert.strictEqual(list._tag, "Unauthorized")
    }).pipe(Effect.provide(layer))
  })

  it.effect.each(["ayu@example.com", ADMIN_EMAIL])("opens for %s", (email) => {
    const { layer, mails } = stocks()
    return Effect.gen(function* () {
      const cookie = yield* signedUp(mails, email)
      const page = yield* stockPageView(headers(cookie), "BBCA", undefined)
      assert.strictEqual(page.code, "BBCA")
      assert.deepStrictEqual(
        yield* stockListView(headers(cookie), "/stocks/BBCA"),
        []
      )
      const { code, read, issuerName } = yield* brokerInventoryView(
        headers(cookie),
        "BBCA",
        { range: "3M" }
      )
      // The code it answered for, a stock's, which the page carries.
      assert.strictEqual(code, "BBCA")
      assert.deepStrictEqual(read.days, [])
      // Named by the stock list's source, which has no BBCA here.
      assert.isUndefined(issuerName)
      // Nothing is filed here.
      assert.isUndefined(
        yield* brokerTradesView(headers(cookie), "BBCA", FILED)
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect.each([
    ["ayu@example.com", false],
    [ADMIN_EMAIL, true],
  ] as const)(
    "gives %s the admin's Disclosure-list link on the Insider tab: %s",
    ([email, admin]) => {
      const { layer, mails } = stocks()
      return Effect.gen(function* () {
        const cookie = yield* signedUp(mails, email)
        const tab = yield* ownershipChangesView(
          headers(cookie),
          "BBCA",
          undefined,
          {}
        )
        assert.strictEqual(tab.code, "BBCA")
        assert.strictEqual(tab.admin, admin)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("answers not found to a code that isn't a stock code", () => {
    const { layer, mails } = stocks()
    return Effect.gen(function* () {
      const cookie = yield* signedUp(mails, "ayu@example.com")
      const error = yield* Effect.flip(
        stockPageView(headers(cookie), "bbca", undefined)
      )
      assert.strictEqual(error._tag, "NotFound")
      const inventory = yield* Effect.flip(
        brokerInventoryView(headers(cookie), "bbca", { range: "3M" })
      )
      assert.strictEqual(inventory._tag, "NotFound")
      const trades = yield* Effect.flip(
        brokerTradesView(headers(cookie), "bbca", FILED)
      )
      assert.strictEqual(trades._tag, "NotFound")
    }).pipe(Effect.provide(layer))
  })
})
