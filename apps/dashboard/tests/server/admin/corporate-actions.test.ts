// Spec apinrdw/kumora#1113, "Seam 3: the admin resolve": the Corporate
// actions page's read and its four admin server functions, over the auth
// seam and memory D1s, each resolve read back through the Broker inventory
// read (seam 1).
import { assert, describe, it } from "@effect/vitest"
import {
  BrokerCode,
  IngestProtocolVersion,
  StockCode,
  WibDate,
} from "@workspace/relay"
import { Unauthorized } from "@workspace/server"
import { DateTime, Effect, Layer } from "effect"

import {
  MAX_LISTED,
  applyCloseFactor,
  applyTermsFactor,
  corporateActionsPage,
  dismissCorporateAction,
  restoreCorporateAction,
} from "@/server/admin/corporate-actions"
import { ArchiveDb } from "@/server/archive/archive-db"
import type { Mail } from "@/server/auth/mailer"
import { writeBuiltDay, type DayBuild } from "@/server/broker-totals/db"
import { brokerInventory } from "@/server/broker-totals/inventory"
import { parseReply } from "@/server/corporate-actions/parse"
import { keepReply } from "@/server/corporate-actions/replies"
import { writeDayClose } from "@/server/day-close/db"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import {
  ADMIN_EMAIL,
  cookiesFrom,
  linkIn,
  post,
  seam,
  send,
} from "../auth/seam.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import {
  seedCorporateActions,
  type SeededCorporateAction,
} from "../corporate-actions/seed-corporate-actions.ts"
import { memoryDayCloseDb } from "../day-close/memory-day-close-db.ts"

const headers = (cookie?: string) =>
  new Headers(cookie === undefined ? {} : { cookie })

const verified = (mails: ReadonlyArray<Mail>) =>
  Effect.fnUntraced(function* (email: string, name: string) {
    yield* post("/sign-up/email", {
      email,
      password: "correct horse",
      name,
      callbackURL: "/",
    })
    return cookiesFrom(yield* send(linkIn(mails.at(-1))))
  })

const RMKE = StockCode.make("RMKE")
const day = (date: string) => WibDate.make(date)

// RMKE's 1:5 split, ex 2026-07-17, held: IDX's previous close was 2,480 ÷ 5.
const RMKE_SPLIT: SeededCorporateAction = {
  code: "RMKE",
  kind: "split",
  exDate: "2026-07-17",
  oldShares: 1,
  newShares: 5,
  status: "held",
}

// BMAS-like 655:104 at 350 on RMKE, ex 2026-11-24, held.
const RMKE_RIGHTS: SeededCorporateAction = {
  code: "RMKE",
  kind: "rights_issue",
  exDate: "2026-11-24",
  oldShares: 655,
  newShares: 104,
  exercisePrice: 350,
  status: "held",
}

const SPLIT_KEY = {
  code: RMKE,
  kind: "split",
  exDate: day("2026-07-17"),
} as const
const RIGHTS_KEY = {
  code: RMKE,
  kind: "rights_issue",
  exDate: day("2026-11-24"),
} as const

// RMKE's split as the page shows it while held, for a caller the page
// shows nothing.
const HELD_SPLIT = {
  ...SPLIT_KEY,
  oldShares: 1,
  newShares: 5,
  exercisePrice: null,
  paidOn: null,
  status: "held",
  factor: null,
  factorBasis: null,
  resolvedBy: null,
} as const

// The action at `key` as the Corporate actions page shows it to the admin,
// which every resolve is sent.
const shown = Effect.fnUntraced(function* (
  cookie: string,
  key: typeof SPLIT_KEY | typeof RIGHTS_KEY
) {
  const { actions } = yield* corporateActionsPage(headers(cookie))
  const action = actions.find(
    ({ kind, exDate }) => kind === key.kind && exDate === key.exDate
  )
  assert.isDefined(action)
  return action
})

// One Day close row of RMKE: its last price and the exchange's previous close.
const dayClose = (date: string, last: number, previousClose?: number) =>
  writeDayClose({
    day: day(date),
    ihsgClose: undefined,
    closes: [
      {
        code: RMKE,
        last,
        ...(previousClose === undefined ? {} : { previousClose }),
        open: last,
        high: last,
        low: last,
        value: 1_000_000,
        volume: 100,
        frequency: 10,
        regularValue: 1_000_000,
      },
    ],
  })

// One built day of RMKE closing at `close`: YP buys 400 lots from AK.
const session = (close: number): DayBuild => ({
  totals: [
    {
      code: RMKE,
      broker: BrokerCode.make("AK"),
      investorType: "F",
      buyLots: 0,
      buyValue: 0,
      sellLots: 400,
      sellValue: 400 * 100 * close,
      buyFreq: 0,
      sellFreq: 40,
    },
    {
      code: RMKE,
      broker: BrokerCode.make("YP"),
      investorType: "D",
      buyLots: 400,
      buyValue: 400 * 100 * close,
      sellLots: 0,
      sellValue: 0,
      buyFreq: 25,
      sellFreq: 0,
    },
  ],
  candles: [
    {
      code: RMKE,
      open: close,
      high: close,
      low: close,
      close,
      volume: 400,
      value: 400 * 100 * close,
      trades: 65,
    },
  ],
  missingTrades: 0,
})

const BUILT_AT = DateTime.makeUnsafe("2026-12-01T10:00:00Z")

const corporateActions = (actions: ReadonlyArray<SeededCorporateAction>) => {
  const auth = seam()
  const archive = memoryArchiveDb()
  seedCorporateActions(archive, actions)
  return {
    ...auth,
    archive,
    layer: Layer.mergeAll(
      auth.layer,
      archive.layer,
      memoryDayCloseDb().layer,
      memoryBrokerTotalsDb().layer
    ),
  }
}

// RMKE's closes around both ex-dates, as the read shows them on 2026-12-01.
const closesRead = Effect.gen(function* () {
  yield* writeBuiltDay(day("2026-07-16"), session(2_480), 1, BUILT_AT)
  yield* writeBuiltDay(day("2026-07-17"), session(500), 1, BUILT_AT)
  const read = yield* brokerInventory(
    RMKE,
    { from: day("2026-07-16"), to: day("2026-07-17") },
    day("2026-12-01")
  )
  return {
    close: read.candles.close.map((close) => Math.round(close * 1e6) / 1e6),
    exDates: read.exDates.map(({ kind, state }) => `${kind} ${state}`),
  }
})

describe("the Corporate actions page", () => {
  it.effect("sends a visitor with no session to sign-in", () => {
    const { layer } = corporateActions([RMKE_SPLIT])
    return Effect.gen(function* () {
      const redirect = new Unauthorized({
        redirectTo: "/sign-in?redirect=%2Fadmin%2Fcorporate-actions",
      })
      assert.deepStrictEqual(
        yield* Effect.flip(corporateActionsPage(headers())),
        redirect
      )
      assert.deepStrictEqual(
        yield* Effect.flip(applyTermsFactor(headers(), HELD_SPLIT)),
        redirect
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "answers not found to a member, and resolves nothing for one",
    () => {
      const { layer, mails } = corporateActions([RMKE_SPLIT])
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)("ayu@example.com", "Ayu")
        for (const resolve of [
          applyTermsFactor,
          applyCloseFactor,
          dismissCorporateAction,
          restoreCorporateAction,
        ]) {
          const refused = yield* Effect.flip(
            resolve(headers(cookie), HELD_SPLIT)
          )
          assert.strictEqual(refused._tag, "NotFound")
        }
        assert.strictEqual(
          (yield* Effect.flip(corporateActionsPage(headers(cookie))))._tag,
          "NotFound"
        )
        assert.deepStrictEqual((yield* closesRead).exDates, ["split held"])
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "lists every corporate action newest ex-date first, a held one needing attention",
    () => {
      const { layer, mails } = corporateActions([
        RMKE_SPLIT,
        RMKE_RIGHTS,
        {
          code: "BAJA",
          kind: "reverse_split",
          exDate: "2026-09-28",
          oldShares: 3,
          newShares: 2,
          status: "applied",
          factor: 1.5,
        },
        {
          code: "AKRA",
          kind: "split",
          exDate: "2026-09-28",
          oldShares: 1,
          newShares: 2,
          status: "dismissed",
        },
      ])
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* corporateActionsPage(headers(cookie))
        assert.deepStrictEqual(page.state, "needs-attention")
        assert.deepStrictEqual(page.held, 2)
        assert.deepStrictEqual<unknown>(page.actions, [
          {
            code: "RMKE",
            kind: "rights_issue",
            exDate: "2026-11-24",
            oldShares: 655,
            newShares: 104,
            exercisePrice: 350,
            paidOn: null,
            status: "held",
            factor: null,
            factorBasis: null,
            resolvedBy: null,
          },
          {
            code: "AKRA",
            kind: "split",
            exDate: "2026-09-28",
            oldShares: 1,
            newShares: 2,
            exercisePrice: null,
            paidOn: null,
            status: "dismissed",
            factor: null,
            factorBasis: null,
            resolvedBy: null,
          },
          {
            code: "BAJA",
            kind: "reverse_split",
            exDate: "2026-09-28",
            oldShares: 3,
            newShares: 2,
            exercisePrice: null,
            paidOn: null,
            status: "applied",
            factor: 1.5,
            factorBasis: null,
            resolvedBy: null,
          },
          {
            code: "RMKE",
            kind: "split",
            exDate: "2026-07-17",
            oldShares: 1,
            newShares: 5,
            exercisePrice: null,
            paidOn: null,
            status: "held",
            factor: null,
            factorBasis: null,
            resolvedBy: null,
          },
        ])
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "is current with nothing held, and nothing archived when empty",
    () => {
      const { layer, mails } = corporateActions([])
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const empty = yield* corporateActionsPage(headers(cookie))
        assert.deepStrictEqual(
          [empty.state, empty.held],
          ["nothing-archived", 0]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "applies Stockbit's factor to a held split, and the read adjusts at once",
    () => {
      const { layer, mails } = corporateActions([RMKE_SPLIT])
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        assert.deepStrictEqual(yield* closesRead, {
          close: [2_480, 500],
          exDates: ["split held"],
        })
        const applied = yield* applyTermsFactor(
          headers(cookie),
          yield* shown(cookie, SPLIT_KEY)
        )
        assert.deepStrictEqual(
          [
            applied.status,
            applied.factor,
            applied.factorBasis,
            applied.resolvedBy,
          ],
          ["applied", 0.2, "terms", ADMIN_EMAIL]
        )
        assert.deepStrictEqual(yield* closesRead, {
          close: [496, 500],
          exDates: ["split adjusted"],
        })
        const page = yield* corporateActionsPage(headers(cookie))
        assert.deepStrictEqual([page.state, page.held], ["current", 0])
      }).pipe(Effect.provide(layer))
    }
  )

  // Calibration: Stockbit's 1:5 says 0.2, but the Day close says 2,480 went
  // to 620 (1:4); the close-derived factor must be the Day close's.
  it.effect("applies the close-derived factor from the Day close", () => {
    const { layer, mails } = corporateActions([RMKE_SPLIT])
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* dayClose("2026-07-15", 2_400)
      yield* dayClose("2026-07-16", 2_480)
      yield* dayClose("2026-07-17", 600, 620)
      const applied = yield* applyCloseFactor(
        headers(cookie),
        yield* shown(cookie, SPLIT_KEY)
      )
      assert.deepStrictEqual(
        [
          applied.status,
          applied.factor,
          applied.factorBasis,
          applied.resolvedBy,
        ],
        ["applied", 0.25, "close", ADMIN_EMAIL]
      )
      assert.deepStrictEqual((yield* closesRead).close, [620, 500])
    }).pipe(Effect.provide(layer))
  })

  // Calibration: read only on the ex-date, RMKE has no previous close there
  // and the factor is refused; IDX's previous close rides to the next trade.
  it.effect(
    "takes the previous close from the next trade when the code didn't trade on its ex-date",
    () => {
      const { layer, mails } = corporateActions([RMKE_SPLIT])
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        yield* dayClose("2026-07-16", 2_480)
        // The ex-date, sealed without an RMKE trade.
        yield* writeDayClose({
          day: day("2026-07-17"),
          ihsgClose: undefined,
          closes: [],
        })
        yield* dayClose("2026-07-20", 600, 620)
        const applied = yield* applyCloseFactor(
          headers(cookie),
          yield* shown(cookie, SPLIT_KEY)
        )
        assert.deepStrictEqual(
          [applied.status, applied.factor, applied.factorBasis],
          ["applied", 0.25, "close"]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "applies a rights issue's TERP over its cum close, or the close-derived factor",
    () => {
      const terms = corporateActions([RMKE_RIGHTS])
      const close = corporateActions([RMKE_RIGHTS])
      const closes = Effect.gen(function* () {
        yield* dayClose("2026-11-23", 428)
        yield* dayClose("2026-11-24", 420, 418)
      })
      const near = (factor: number | null) =>
        factor === null ? null : Math.round(factor * 1e6) / 1e6
      return Effect.gen(function* () {
        const byTerms = yield* Effect.gen(function* () {
          const cookie = yield* verified(terms.mails)(ADMIN_EMAIL, "Adi")
          yield* closes
          return yield* applyTermsFactor(
            headers(cookie),
            yield* shown(cookie, RIGHTS_KEY)
          )
        }).pipe(Effect.provide(terms.layer))
        const byClose = yield* Effect.gen(function* () {
          const cookie = yield* verified(close.mails)(ADMIN_EMAIL, "Adi")
          yield* closes
          return yield* applyCloseFactor(
            headers(cookie),
            yield* shown(cookie, RIGHTS_KEY)
          )
        }).pipe(Effect.provide(close.layer))
        assert.deepStrictEqual(
          [near(byTerms.factor), byTerms.factorBasis],
          [0.975029, "terms"]
        )
        assert.deepStrictEqual(
          [near(byClose.factor), byClose.factorBasis],
          [0.976636, "close"]
        )
      })
    }
  )

  it.effect(
    "takes no cum close from before an unsealed trading day, for either factor",
    () => {
      const { layer, mails } = corporateActions([RMKE_RIGHTS])
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        // Months before the ex-date, with the days between never sealed.
        yield* dayClose("2026-01-14", 900)
        yield* dayClose("2026-11-24", 420, 418)
        const seen = yield* shown(cookie, RIGHTS_KEY)
        for (const apply of [applyTermsFactor, applyCloseFactor]) {
          const refused = yield* Effect.flip(apply(headers(cookie), seen))
          assert.strictEqual(refused._tag, "Conflict")
        }
        assert.deepStrictEqual(yield* shown(cookie, RIGHTS_KEY), seen)
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "refuses a factor it has no Day close for, and changes nothing",
    () => {
      const { layer, mails } = corporateActions([RMKE_SPLIT, RMKE_RIGHTS])
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const rights = yield* Effect.flip(
          applyTermsFactor(headers(cookie), yield* shown(cookie, RIGHTS_KEY))
        )
        assert.strictEqual(rights._tag, "Conflict")
        const split = yield* Effect.flip(
          applyCloseFactor(headers(cookie), yield* shown(cookie, SPLIT_KEY))
        )
        assert.strictEqual(split._tag, "Conflict")
        const page = yield* corporateActionsPage(headers(cookie))
        assert.deepStrictEqual(
          page.actions.map(({ status }) => status),
          ["held", "held"]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "lists the newest 500 corporate actions and still counts every held one",
    () => {
      // One more than the page lists.
      const { layer, mails } = corporateActions(
        Array.from({ length: MAX_LISTED + 1 }, (_, index) => ({
          ...RMKE_SPLIT,
          exDate: new Date(Date.UTC(2020, 0, 1 + index))
            .toISOString()
            .slice(0, 10),
        }))
      )
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const page = yield* corporateActionsPage(headers(cookie))
        assert.lengthOf(page.actions, MAX_LISTED)
        assert.strictEqual(page.actions[0]!.exDate, "2021-05-15")
        assert.strictEqual(page.actions.at(-1)!.exDate, "2020-01-02")
        assert.strictEqual(page.held, 501)
        assert.strictEqual(page.total, 501)
        assert.strictEqual(page.state, "needs-attention")
        // A filter is read on the server, so a status's actions are never
        // cut by another's.
        const applied = yield* corporateActionsPage(headers(cookie), "applied")
        assert.deepStrictEqual(
          [applied.actions.length, applied.total, applied.held],
          [0, 0, 501]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "refuses a factor computed from terms a reply replaced before it was written",
    () => {
      const { layer, mails, archive } = corporateActions([RMKE_SPLIT])
      // Stockbit's correction to 1:4 is parsed between the admin's read of
      // the action and the write of its factor.
      const corrected = Layer.effect(
        ArchiveDb,
        Effect.gen(function* () {
          const inner = yield* ArchiveDb
          return ArchiveDb.of({
            batch: (statements) => {
              if (statements.some(({ sql }) => sql.startsWith("UPDATE")))
                archive.database.exec(
                  "UPDATE corporate_action SET new_shares = 4"
                )
              return inner.batch(statements)
            },
          })
        })
      ).pipe(Layer.provide(archive.layer))
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const refused = yield* Effect.flip(
          applyTermsFactor(
            headers(cookie),
            yield* shown(cookie, SPLIT_KEY)
          ).pipe(Effect.provide(corrected))
        )
        assert.strictEqual(refused._tag, "Conflict")
        const page = yield* corporateActionsPage(headers(cookie))
        assert.deepStrictEqual(
          page.actions.map(({ newShares, status, factor, resolvedBy }) => ({
            newShares,
            status,
            factor,
            resolvedBy,
          })),
          [{ newShares: 4, status: "held", factor: null, resolvedBy: null }]
        )
      }).pipe(Effect.provide(layer))
    }
  )

  // The page stays open while a reply, a check or another admin changes the
  // action it shows: the click names the row the admin saw, and none of
  // these resolves one that is no longer that row.
  for (const { name, seeded, resolve, change } of [
    {
      name: "Stockbit's factor to terms a reply corrected",
      seeded: RMKE_SPLIT,
      resolve: applyTermsFactor,
      change: "new_shares = 10",
    },
    {
      name: "the close-derived factor to an ex-date's terms a reply corrected",
      seeded: RMKE_SPLIT,
      resolve: applyCloseFactor,
      change: "new_shares = 10",
    },
    {
      name: "a dismissal to a held action a check applied",
      seeded: RMKE_SPLIT,
      resolve: dismissCorporateAction,
      change: "status = 'applied', factor = 0.2, factor_basis = 'terms'",
    },
    {
      name: "a dismissal to an applied action whose factor another admin changed",
      seeded: { ...RMKE_SPLIT, status: "applied", factor: 0.2 },
      resolve: dismissCorporateAction,
      change: "factor = 0.25, factor_basis = 'close'",
    },
    {
      name: "a restore to a dismissed action whose factor another admin changed",
      seeded: { ...RMKE_SPLIT, status: "dismissed", factor: 0.2 },
      resolve: restoreCorporateAction,
      change: "factor = 0.25, factor_basis = 'close'",
    },
  ] as const)
    it.effect(
      `refuses ${name} after the page showed it, and changes nothing`,
      () => {
        const { layer, mails, archive } = corporateActions([seeded])
        const stored = () =>
          archive.database.prepare("SELECT * FROM corporate_action").all()
        return Effect.gen(function* () {
          const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
          yield* dayClose("2026-07-16", 2_480)
          yield* dayClose("2026-07-17", 620, 620)
          const before = yield* shown(cookie, SPLIT_KEY)
          archive.database.exec(`UPDATE corporate_action SET ${change}`)
          const changed = stored()
          const refused = yield* Effect.flip(resolve(headers(cookie), before))
          assert.deepStrictEqual(
            [refused._tag, refused.message],
            [
              "Conflict",
              "This corporate action changed meanwhile. Reload the page.",
            ]
          )
          assert.deepStrictEqual(stored(), changed)
        }).pipe(Effect.provide(layer))
      }
    )

  // Seam 2 into seam 3: the parse applies RMKE's split from its terms, so a
  // dismissed one restores to applied, not to held.
  it.effect(
    "restores an action the parse applied to its factor from the terms",
    () => {
      const { layer, mails } = corporateActions([])
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        yield* dayClose("2026-07-16", 2_480)
        yield* dayClose("2026-07-17", 500, 496)
        yield* parseReply(
          yield* keepReply({
            _tag: "CorporateActionReply",
            protocolVersion: IngestProtocolVersion,
            type: "stocksplit",
            receivedAt: DateTime.makeUnsafe("2026-12-01T01:40:00.000Z"),
            body: JSON.stringify({
              data: {
                stocksplit: [
                  {
                    stocksplit_id: "5001",
                    company_symbol: "RMKE",
                    stocksplit_exdate: "2026-07-17",
                    stocksplit_old: "1",
                    stocksplit_new: "5",
                  },
                ],
              },
            }),
          })
        )
        const parsed = (yield* corporateActionsPage(headers(cookie))).actions
        assert.deepStrictEqual(
          parsed.map(({ status, factor, factorBasis, resolvedBy }) => [
            status,
            factor,
            factorBasis,
            resolvedBy,
          ]),
          [["applied", 0.2, "terms", null]]
        )
        yield* dismissCorporateAction(
          headers(cookie),
          yield* shown(cookie, SPLIT_KEY)
        )
        const restored = yield* restoreCorporateAction(
          headers(cookie),
          yield* shown(cookie, SPLIT_KEY)
        )
        assert.deepStrictEqual(
          [restored.status, restored.factor, restored.factorBasis],
          ["applied", 0.2, "terms"]
        )
        assert.deepStrictEqual(yield* closesRead, {
          close: [496, 500],
          exDates: ["split adjusted"],
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect(
    "dismisses an applied action, and a restore applies its factor again",
    () => {
      const { layer, mails } = corporateActions([RMKE_SPLIT])
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        const other = yield* verified(mails)("ops@example.com", "Ops")
        yield* applyTermsFactor(
          headers(cookie),
          yield* shown(cookie, SPLIT_KEY)
        )
        // ops isn't an admin: only the configured admin resolves.
        assert.strictEqual(
          (yield* Effect.flip(
            dismissCorporateAction(
              headers(other),
              yield* shown(cookie, SPLIT_KEY)
            )
          ))._tag,
          "NotFound"
        )
        const dismissed = yield* dismissCorporateAction(
          headers(cookie),
          yield* shown(cookie, SPLIT_KEY)
        )
        assert.deepStrictEqual(
          [dismissed.status, dismissed.resolvedBy],
          ["dismissed", ADMIN_EMAIL]
        )
        assert.deepStrictEqual(yield* closesRead, {
          close: [2_480, 500],
          exDates: [],
        })
        const restored = yield* restoreCorporateAction(
          headers(cookie),
          yield* shown(cookie, SPLIT_KEY)
        )
        assert.deepStrictEqual(
          [restored.status, restored.factor, restored.factorBasis],
          ["applied", 0.2, "terms"]
        )
        assert.deepStrictEqual(yield* closesRead, {
          close: [496, 500],
          exDates: ["split adjusted"],
        })
      }).pipe(Effect.provide(layer))
    }
  )

  it.effect("restores a dismissed held action to held", () => {
    const { layer, mails } = corporateActions([RMKE_SPLIT])
    return Effect.gen(function* () {
      const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
      yield* dismissCorporateAction(
        headers(cookie),
        yield* shown(cookie, SPLIT_KEY)
      )
      assert.deepStrictEqual((yield* closesRead).exDates, [])
      const restored = yield* restoreCorporateAction(
        headers(cookie),
        yield* shown(cookie, SPLIT_KEY)
      )
      assert.deepStrictEqual(
        [restored.status, restored.factor, restored.resolvedBy],
        ["held", null, ADMIN_EMAIL]
      )
      assert.deepStrictEqual(yield* closesRead, {
        close: [2_480, 500],
        exDates: ["split held"],
      })
    }).pipe(Effect.provide(layer))
  })

  it.effect(
    "refuses a resolve its status doesn't take, or an unknown action",
    () => {
      const { layer, mails } = corporateActions([
        { ...RMKE_SPLIT, status: "applied", factor: 0.2 },
      ])
      return Effect.gen(function* () {
        const cookie = yield* verified(mails)(ADMIN_EMAIL, "Adi")
        for (const resolve of [
          applyTermsFactor,
          applyCloseFactor,
          restoreCorporateAction,
        ]) {
          const refused = yield* Effect.flip(
            resolve(headers(cookie), yield* shown(cookie, SPLIT_KEY))
          )
          assert.strictEqual(refused._tag, "Conflict")
        }
        // A row the table doesn't hold.
        const unknown = yield* Effect.flip(
          dismissCorporateAction(headers(cookie), {
            ...HELD_SPLIT,
            ...RIGHTS_KEY,
            exercisePrice: 350,
          })
        )
        assert.strictEqual(unknown._tag, "NotFound")
        assert.deepStrictEqual((yield* closesRead).close, [496, 500])
      }).pipe(Effect.provide(layer))
    }
  )
})
