// Why a holder's report doesn't add up, in the words shown. Reports named by
// a stock code are Production's, as the forms state them.
import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { notAddingUp, type ReportedChange } from "@/domain/not-adding-up"

const DAY = WibDate.make("2026-11-24")

type Kind = ReportedChange["transactions"][number]["kind"]

const reasonOf = (
  before: number | null,
  after: number | null,
  ...transactions: ReadonlyArray<
    readonly [kind: Kind, shares: number | null, date?: string]
  >
) =>
  notAddingUp(
    {
      sharesBefore: before,
      sharesAfter: after,
      transactions: transactions.map(([kind, shares, date = null]) => ({
        kind,
        shares,
        date,
      })),
    },
    DAY
  )

describe("why a holder's report doesn't add up", () => {
  it.effect("is none for one that does", () =>
    Effect.gen(function* () {
      assert.isNull(yield* reasonOf(100, 150, ["buy", 50, "2026-11-24"]))
      assert.isNull(yield* reasonOf(100, 100))
      assert.isNull(yield* reasonOf(100, 150, ["other", 100], ["other", 50]))
      // Shares before, after or of a transaction go unstated.
      assert.isNull(yield* reasonOf(null, 150))
      assert.isNull(yield* reasonOf(100, null))
      assert.isNull(yield* reasonOf(100, 150, ["sell", 10], ["buy", null]))
    })
  )

  it.effect("the holding didn't change, but a transaction is listed", () =>
    Effect.gen(function* () {
      // BAJA
      assert.strictEqual(
        yield* reasonOf(296_016_000, 296_016_000, ["other", 296_016_000]),
        "Holding unchanged at 296,016,000; 296,016,000 listed as other"
      )
      // KETR
      assert.strictEqual(
        yield* reasonOf(0, 0, ["sell", 994_372_000]),
        "Holding unchanged at 0; 994,372,000 sold"
      )
    })
  )

  it.effect("the holding changed, but no transaction is listed", () =>
    Effect.gen(function* () {
      // SPMA
      assert.strictEqual(
        yield* reasonOf(229_967_759, 224_017_759),
        "Holding falls 5,950,000; no transaction listed"
      )
    })
  )

  it.effect("buys and sells are reversed", () =>
    Effect.gen(function* () {
      // BKSL
      assert.strictEqual(
        yield* reasonOf(7_156_154_800, 8_845_285_800, ["sell", 1_689_131_000]),
        "Holding rises 1,689,131,000; 1,689,131,000 sold, the same amount the other way"
      )
      assert.strictEqual(
        yield* reasonOf(1000, 700, ["buy", 500], ["sell", 200]),
        "Holding falls 300; net 300 bought, the same amount the other way"
      )
    })
  )

  it.effect("the amount equals the holding, not the change", () =>
    Effect.gen(function* () {
      // PRDA
      assert.strictEqual(
        yield* reasonOf(46_681_000, 47_347_600, ["buy", 47_347_600]),
        "Holding rises 666,600; 47,347,600 bought, the same as the holding after"
      )
      // WIFI
      assert.strictEqual(
        yield* reasonOf(1_473_435_404, 2_889_087_404, ["buy", 1_473_435_404]),
        "Holding rises 1,415,652,000; 1,473,435,404 bought, the same as the holding before"
      )
      // VISI
      assert.strictEqual(
        yield* reasonOf(312_420_000, 336_564_900, ["other", 336_564_900]),
        "Holding rises 24,144,900; 336,564,900 listed as other, the same as the holding after"
      )
      // Several that make up the holding between them.
      assert.strictEqual(
        yield* reasonOf(1000, 5000, ["buy", 2000], ["buy", 3000]),
        "Holding rises 4,000; 5,000 bought, the same as the holding after"
      )
    })
  )

  it.effect("the amount is off by exactly 10 or 100 times", () =>
    Effect.gen(function* () {
      // DEWI
      assert.strictEqual(
        yield* reasonOf(145_934_400, 160_710_200, ["buy", 147_758]),
        "Holding rises 14,775,800; 147,758 bought, 100 times less"
      )
      // WGSH
      assert.strictEqual(
        yield* reasonOf(9990, 9764, ["sell", 22_600]),
        "Holding falls 226; 22,600 sold, 100 times more"
      )
      // SQMI
      assert.strictEqual(
        yield* reasonOf(2_445_341_129, 2_489_183_129, ["buy", 4_384_200]),
        "Holding rises 43,842,000; 4,384,200 bought, 10 times less"
      )
      // NAYZ
      assert.strictEqual(
        yield* reasonOf(600_000, 15_600_000, ["other", 150_000_000]),
        "Holding rises 15,000,000; 150,000,000 listed as other, 10 times more"
      )
    })
  )

  it.effect("else is the gap between the holding and the transactions", () =>
    Effect.gen(function* () {
      // IMPC
      assert.strictEqual(
        yield* reasonOf(
          19_774_987_500,
          19_784_562_900,
          ["buy", 376_700],
          ["buy", 198_700],
          ["buy", 3_000_000]
        ),
        "Holding rises 9,575,400; 3,575,400 bought, a gap of 6,000,000 shares"
      )
      // DEWI: near 10 times, but not exactly.
      assert.strictEqual(
        yield* reasonOf(160_710_200, 155_418_700, ["sell", 53_510_000]),
        "Holding falls 5,291,500; 53,510,000 sold, a gap of 48,218,500 shares"
      )
      // NSSS: the other way, but not the same amount.
      assert.strictEqual(
        yield* reasonOf(1_329_374_700, 655_853_500, ["buy", 626_879_300]),
        "Holding falls 673,521,200; 626,879,300 bought, a gap of 1,300,400,500 shares"
      )
      // CYBR's totals: both ways, as their net.
      assert.strictEqual(
        yield* reasonOf(
          157_912_800,
          153_576_200,
          ["buy", 1_984_600],
          ["sell", 6_281_200]
        ),
        "Holding falls 4,336,600; net 4,296,600 sold, a gap of 40,000 shares"
      )
      // TOTL: as much bought as sold, so no net.
      assert.strictEqual(
        yield* reasonOf(
          2_300_000,
          2_350_000,
          ["buy", 50_000],
          ["sell", 50_000]
        ),
        "Holding rises 50,000; as much bought as sold, a gap of 50,000 shares"
      )
      // 10 times less, but the other way.
      assert.strictEqual(
        yield* reasonOf(5000, 4000, ["buy", 100]),
        "Holding falls 1,000; 100 bought, a gap of 1,100 shares"
      )
      // An empty holding is no likeness for an amount of nothing.
      assert.strictEqual(
        yield* reasonOf(0, 100, ["buy", 50], ["sell", 50]),
        "Holding rises 100; as much bought as sold, a gap of 100 shares"
      )
      // AMOR: one other transaction can only be nearer one way.
      assert.strictEqual(
        yield* reasonOf(120_000_000, 125_463_600, ["other", 463_600]),
        "Holding rises 5,463,600; 463,600 listed as other, a gap of 5,000,000 shares"
      )
    })
  )

  it.effect(
    "takes the smallest gap any directions of the other transactions leave",
    () =>
      Effect.gen(function* () {
        // BTPS: 1 bought, and 1 in or out.
        assert.strictEqual(
          yield* reasonOf(0, 1, ["buy", 1], ["other", 1]),
          "Holding rises 1; 1 bought, 1 listed as other, a gap of at least 1 share"
        )
        // 100 in and 30 out are 20 over; both in are 80 over.
        assert.strictEqual(
          yield* reasonOf(100, 150, ["other", 100], ["other", 30]),
          "Holding rises 50; 130 listed as other, a gap of at least 20 shares"
        )
      })
  )

  it.effect("a date isn't real, or is after the disclosure", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* reasonOf(100, 150, ["buy", 50, "2026-02-30"]),
        'A transaction is dated "2026-02-30", not a real date'
      )
      assert.strictEqual(
        yield* reasonOf(100, 150, ["buy", 50, "24/11/2026"]),
        'A transaction is dated "24/11/2026", not a real date'
      )
      assert.strictEqual(
        yield* reasonOf(
          100,
          150,
          ["buy", 20, "2026-11-24"],
          ["buy", 30, "2026-11-25"]
        ),
        "A transaction is dated 2026-11-25, after the disclosure on 2026-11-24"
      )
      // Shares unstated still leave a date to check.
      assert.strictEqual(
        yield* reasonOf(null, 150, ["buy", 50, "2026-11-25"]),
        "A transaction is dated 2026-11-25, after the disclosure on 2026-11-24"
      )
    })
  )
})

describe("when two reasons fit", () => {
  it.effect("an unchanged holding comes before the amount equalling it", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* reasonOf(700, 700, ["buy", 700]),
        "Holding unchanged at 700; 700 bought"
      )
    })
  )

  it.effect("reversed comes before the amount equalling the holding", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* reasonOf(0, 500, ["sell", 500]),
        "Holding rises 500; 500 sold, the same amount the other way"
      )
    })
  )

  it.effect("the amount equalling the holding comes before 10 times", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* reasonOf(900, 1000, ["buy", 1000]),
        "Holding rises 100; 1,000 bought, the same as the holding after"
      )
    })
  )

  it.effect("the shares come before a date", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* reasonOf(100, 150, ["buy", 40, "2026-11-25"]),
        "Holding rises 50; 40 bought, a gap of 10 shares"
      )
    })
  )
})
