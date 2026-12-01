// The Holder map from an ultimate beneficial owner, through its read, search
// and view model, in the world of holder-map-owners.test.ts.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { HolderKey, isOneWord, Month } from "@/domain/holdings"
import { holderMapView } from "@/lib/holder-map"
import { ownerRowText } from "@/lib/holder-map-owners"
import {
  findFoci,
  type HolderMapSearch,
  queryOf,
} from "@/lib/holder-map-search"
import { holderMapRead } from "@/server/holdings/holder-map"
import { holderMapSearchList } from "@/server/holdings/holder-map-search-list"

import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { fixture } from "../register-reports/world.ts"
import { naming, parsed, type Parsed } from "./owners-world.ts"

const code = (text: string) => StockCode.make(text)
const key = (text: string) => HolderKey.make(text)
const day = (text: string) => WibDate.make(text)

const readOf = (w: Parsed, search: HolderMapSearch) =>
  Effect.flatMap(queryOf(search), holderMapRead).pipe(
    Effect.provide(Layer.merge(w.holdings.layer, memoryBrokerTotalsDb().layer))
  )

const focusOf = Effect.fnUntraced(function* (
  w: Parsed,
  search: HolderMapSearch
) {
  const { focus } = yield* holderMapView(yield* readOf(w, search))
  assert.isDefined(focus)
  return focus
})
type Focus = Effect.Success<ReturnType<typeof focusOf>>

// The stocks a focus's panel lists as reporting it or its owners, with whom.
const reported = (focus: Focus) =>
  focus.reported.map((stock) => [
    stock.code,
    ...stock.owners.map((owner) => owner.key),
  ])

const ownerLinks = ({ graph }: Focus) =>
  graph.links.flatMap(({ kind, source, target }) =>
    kind === "owner" ? [`${source} ${target}`] : []
  )

const nodeOf = ({ graph }: Focus, id: string) =>
  graph.nodes.find((node) => node.id === id)

const held = ({ bands }: Focus) =>
  bands.flatMap(({ holders }) => holders.map((holding) => holding.code))

// What the search finds, and what each says it is.
const found = Effect.fnUntraced(function* (
  w: Parsed,
  query: string,
  asOf?: string
) {
  const list = yield* holderMapSearchList(
    asOf === undefined ? undefined : day(asOf)
  ).pipe(Effect.provide(w.holdings.layer))
  return (yield* findFoci(list, query, 50)).map((match) =>
    match.kind === "holder"
      ? `${match.reportedAs === undefined ? "holder" : "holder and owner"} ${match.key}`
      : match.kind === "owner"
        ? `owner ${match.key}${match.of === undefined ? "" : ` of ${match.of}`}`
        : match.code
  )
})

const BUDI = key("BUDI CONTOH")
const correction = {
  stamp: "20261120090000",
  number: "E009/CORRECTION",
  files: ["correction.pdf"],
}

// Budi Contoh, no holder, reported by two stocks, one of them of holders.
const budi = Effect.gen(function* () {
  return yield* parsed(
    ["TRUE", yield* naming("Budi Contoh")],
    ["BSDE", yield* naming("Budi Contoh")]
  )
})

describe("Holder map, an ultimate beneficial owner's focus", () => {
  it.effect("lists the stocks that report an owner with no holding", () =>
    Effect.gen(function* () {
      const focus = yield* focusOf(yield* budi, { holder: BUDI })
      assert.strictEqual(focus.title, "Budi Contoh")
      assert.deepStrictEqual(held(focus), [])
      assert.deepStrictEqual(reported(focus), [
        ["BSDE", BUDI],
        ["TRUE", BUDI],
      ])
      const [bsde] = focus.reported
      assert.deepInclude(bsde, {
        issuerName: "BUMI SERPONG DAMAI Tbk",
        period: Month.make("2026-10"),
        published: day("2026-11-10"),
      })
      assert.deepStrictEqual(
        yield* Effect.forEach(bsde?.owners[0]?.rows ?? [], ownerRowText),
        ["Directly: 30,31 %"]
      )
      // A map of its own, each stock a hop out with no stake.
      assert.deepInclude(nodeOf(focus, "holder:BUDI CONTOH"), {
        focus: true,
        ownerOnly: true,
      })
      assert.deepInclude(nodeOf(focus, "stock:TRUE"), {
        band: undefined,
        holding: undefined,
        stakeHundredths: undefined,
        value: undefined,
        hop: 2,
      })
      assert.deepStrictEqual(ownerLinks(focus), [
        "holder:BUDI CONTOH stock:BSDE",
        "holder:BUDI CONTOH stock:TRUE",
      ])
      assert.lengthOf(focus.graph.nodes, 3)
    })
  )

  it.effect("lists them apart from the stocks it holds", () =>
    Effect.gen(function* () {
      const w = yield* parsed(
        ["AADI", fixture("aadi-2026-10")],
        ["TRUE", yield* naming("Edwin Soeryadjaya")]
      )
      const holder = key("EDWIN SOERYADJAYA")
      const focus = yield* focusOf(w, { holder })
      const before = yield* focusOf(yield* parsed(), { holder })
      // It holds AADI, whose report names it too.
      assert.deepStrictEqual(focus.bands, before.bands)
      assert.deepStrictEqual(focus.beyond, before.beyond)
      assert.include(held(focus), code("AADI"))
      assert.notInclude(held(focus), code("TRUE"))
      assert.deepStrictEqual(reported(focus), [
        ["AADI", holder],
        ["TRUE", holder],
      ])
      // The holding's link stays its only one.
      assert.deepStrictEqual(ownerLinks(focus), [
        "holder:EDWIN SOERYADJAYA stock:TRUE",
      ])
      const head = nodeOf(focus, "holder:EDWIN SOERYADJAYA")
      assert.isFalse(head?.ownerOnly)
      assert.isDefined(head?.owner)
    })
  )

  it.effect("takes each stock's report as of the day alone", () =>
    Effect.gen(function* () {
      const w = yield* parsed(
        ["TRUE", yield* naming("Budi Contoh")],
        ["TRUE", yield* naming("After Contoh"), correction],
        ["BSDE", yield* naming("Budi Contoh")]
      )
      const on = (asOf: string) =>
        Effect.map(focusOf(w, { holder: BUDI, day: day(asOf) }), reported)
      assert.deepStrictEqual(yield* on("2026-06-25"), [])
      assert.deepStrictEqual(yield* on("2026-11-19"), [
        ["BSDE", BUDI],
        ["TRUE", BUDI],
      ])
      // TRUE's correction no longer names it.
      assert.deepStrictEqual(yield* on("2026-11-20"), [["BSDE", BUDI]])
      // Nor on a day with no above-5% report.
      assert.deepStrictEqual(yield* on("2026-11-21"), [])
    })
  )

  it.effect("says nothing for a key no report names", () =>
    Effect.gen(function* () {
      const focus = yield* focusOf(yield* budi, { holder: key("NO ONE") })
      assert.deepStrictEqual(reported(focus), [])
      assert.lengthOf(focus.graph.nodes, 1)
    })
  )

  it.effect("reads a stock focus's own row for no other focus", () =>
    Effect.gen(function* () {
      const read = yield* readOf(yield* budi, { holder: BUDI })
      assert.isUndefined(read.registerReport)
      assert.deepStrictEqual(read.owners, [])
    })
  )
})

describe("Holder map, a stock focus's owners' other stocks", () => {
  it.effect("draws each beyond its owner", () =>
    Effect.gen(function* () {
      const focus = yield* focusOf(yield* budi, { stock: code("TRUE") })
      assert.deepStrictEqual(reported(focus), [["BSDE", BUDI]])
      assert.deepInclude(nodeOf(focus, "stock:BSDE"), {
        issuerName: "BUMI SERPONG DAMAI Tbk",
        hop: 3,
        band: undefined,
      })
      assert.deepStrictEqual(ownerLinks(focus), [
        "holder:BUDI CONTOH stock:TRUE",
        "holder:BUDI CONTOH stock:BSDE",
      ])
    })
  )

  it.effect("links none to a stock the owner holds", () =>
    Effect.gen(function* () {
      const w = yield* budi
      for (const [stock, at] of [
        ["TRUE", 998],
        ["BSDE", 999],
      ] as const)
        w.holdings.database
          .prepare(
            `INSERT INTO above_1_holding VALUES ('2026-10-30', ?, ?, 'ISSUER',
              'BUDI CONTOH', ?, NULL, 'ID', 'local', NULL, NULL, NULL, 2000000,
              0, 2000000, 200)`
          )
          .run(stock, at, BUDI)
      const focus = yield* focusOf(w, { stock: code("TRUE") })
      assert.deepStrictEqual(reported(focus), [["BSDE", BUDI]])
      assert.deepInclude(nodeOf(focus, "stock:BSDE"), { hop: 2 })
      assert.deepStrictEqual(ownerLinks(focus), [])
    })
  )

  it.effect("takes the report as of the day, not any that named them", () =>
    Effect.gen(function* () {
      const w = yield* parsed(
        ["BSDE", yield* naming("Budi Contoh")],
        ["BSDE", yield* naming("After Contoh"), correction],
        ["TRUE", yield* naming("Budi Contoh")]
      )
      const on = (asOf: string) =>
        Effect.map(
          focusOf(w, { stock: code("TRUE"), day: day(asOf) }),
          reported
        )
      assert.deepStrictEqual(yield* on("2026-11-19"), [["BSDE", BUDI]])
      assert.deepStrictEqual(yield* on("2026-11-20"), [])
    })
  )

  it.effect("changes no other part of the read", () =>
    Effect.gen(function* () {
      const {
        reported: stocks,
        issuers,
        ...read
      } = yield* readOf(yield* budi, { stock: code("TRUE") })
      const alone = yield* readOf(
        yield* parsed(["TRUE", yield* naming("Budi Contoh")]),
        { stock: code("TRUE") }
      )
      assert.lengthOf(stocks, 1)
      assert.deepStrictEqual(
        { ...read, reported: [], issuers: alone.issuers },
        alone
      )
      assert.includeDeepMembers([...issuers], [...alone.issuers])
    })
  )
})

// Rudy, reported by two stocks and a ≥1% holder of a third.
const RUDY = key("RUDY")
const rudy = Effect.gen(function* () {
  const w = yield* parsed(
    ["TRUE", yield* naming("Rudy")],
    ["BSDE", yield* naming("Rudy")]
  )
  w.holdings.database
    .prepare(
      `INSERT INTO above_1_holding VALUES ('2026-10-30', 'TLKM', 999,
        'TELKOM INDONESIA (PERSERO) Tbk', 'RUDY', 'RUDY', NULL, 'ID', 'local',
        NULL, NULL, NULL, 2000000, 0, 2000000, 200)`
    )
    .run()
  return w
})

describe("Holder map, one one-word owner in two stocks", () => {
  it.effect("draws a stock's own, with no other stock", () =>
    Effect.gen(function* () {
      const focus = yield* focusOf(yield* rudy, { stock: code("TRUE") })
      assert.deepStrictEqual(reported(focus), [])
      assert.isUndefined(nodeOf(focus, "stock:BSDE"))
      assert.isUndefined(nodeOf(focus, "stock:TLKM"))
      assert.deepStrictEqual(ownerLinks(focus), ["holder:RUDY stock:TRUE"])
      assert.deepStrictEqual(nodeOf(focus, "holder:RUDY")?.refocus, {
        holder: RUDY,
        of: code("TRUE"),
      })
    })
  )

  it.effect("focuses one stock's owner, holding nothing", () =>
    Effect.gen(function* () {
      const w = yield* rudy
      const focus = yield* focusOf(w, { holder: RUDY, of: code("TRUE") })
      assert.deepInclude(focus, {
        kind: "holder",
        of: code("TRUE"),
        title: "Rudy",
      })
      assert.deepStrictEqual(held(focus), [])
      assert.deepStrictEqual(focus.offList, [])
      assert.deepStrictEqual(reported(focus), [["TRUE", RUDY]])
      assert.deepStrictEqual(
        focus.graph.nodes.map(({ id }) => id),
        ["holder:RUDY", "stock:TRUE"]
      )
      // Two maps, of two people.
      const other = yield* focusOf(w, { holder: RUDY, of: code("BSDE") })
      assert.deepStrictEqual(reported(other), [["BSDE", RUDY]])
      assert.notStrictEqual(focus.graph.key, other.graph.key)
    })
  )

  it.effect("focuses the holder of the key, reported by no stock", () =>
    Effect.gen(function* () {
      const focus = yield* focusOf(yield* rudy, { holder: RUDY })
      assert.deepStrictEqual(held(focus), [code("TLKM")])
      assert.deepStrictEqual(reported(focus), [])
    })
  )

  it.effect("searches each apart from the other and from the holder", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* found(yield* rudy, "rudy"), [
        "holder RUDY",
        "owner RUDY of BSDE",
        "owner RUDY of TRUE",
      ])
    })
  )

  it.effect("is the holder of the key in the stock that reports it", () =>
    Effect.gen(function* () {
      const w = yield* rudy
      w.holdings.database.exec(
        "UPDATE above_1_holding SET stock_code = 'TRUE' WHERE holder_key = 'RUDY'"
      )
      assert.deepStrictEqual(yield* found(w, "rudy"), [
        "holder and owner RUDY",
        "owner RUDY of BSDE",
      ])
      for (const of of [undefined, code("TRUE")]) {
        const focus = yield* focusOf(w, { holder: RUDY, of })
        assert.deepInclude(focus, { kind: "holder", of: undefined })
        assert.deepStrictEqual(held(focus), [code("TRUE")])
        assert.deepStrictEqual(reported(focus), [["TRUE", RUDY]])
      }
      const focus = yield* focusOf(w, { stock: code("TRUE") })
      assert.deepStrictEqual(nodeOf(focus, "holder:RUDY")?.refocus, {
        holder: RUDY,
      })
    })
  )

  it.effect("takes no stock with a key of several words", () =>
    Effect.gen(function* () {
      assert.isTrue(yield* isOneWord(RUDY))
      assert.isFalse(yield* isOneWord(BUDI))
      const read = yield* holderMapRead({
        focus: { kind: "holder", key: BUDI, of: code("TRUE") },
        day: undefined,
      }).pipe(
        Effect.provide(
          Layer.merge(
            (yield* budi).holdings.layer,
            memoryBrokerTotalsDb().layer
          )
        )
      )
      assert.deepStrictEqual(
        read.reported.map((stock) => stock.code),
        [code("BSDE"), code("TRUE")]
      )
      assert.notProperty(read.focus, "of")
    })
  )
})

describe("Holder map, an owner a repeat block folds", () => {
  // A block of CNTH on the day, its shares in one account of `account`'s.
  const block = (
    { holdings: { database } }: Parsed,
    no: number,
    name: string,
    holder: string,
    account: string,
    shares: number
  ) => {
    database
      .prepare(
        `INSERT INTO above_5_holder VALUES ('2026-11-20', 'CNTH', ?,
          'CONTOH TBK', ?, ?, ?, ?)`
      )
      .run(no, name, holder, shares, shares)
    database
      .prepare(
        `INSERT INTO above_5_account VALUES ('2026-11-20', 'CNTH', ?, 1,
          'PT CUSTODIAN', ?, 'local', NULL, NULL, ?)`
      )
      .run(no, account, shares)
  }

  // Beta's block of CNTH repeats Alpha's, so Beta is Alpha there.
  const folded = Effect.gen(function* () {
    const w = yield* parsed(
      ["CNTH", yield* naming("Beta Contoh")],
      ["TRUE", yield* naming("Beta Contoh")]
    )
    block(w, 1, "PT ALPHA CONTOH", "ALPHA CONTOH", "PT ALPHA CONTOH", 1000)
    block(w, 2, "BETA CONTOH", "BETA CONTOH", "PT ALPHA CONTOH", 1000)
    return w
  })

  it.effect("is that holder in the stock, and itself in any other", () =>
    Effect.gen(function* () {
      const w = yield* folded
      const alpha = key("ALPHA CONTOH")
      const beta = key("BETA CONTOH")
      assert.deepStrictEqual(reported(yield* focusOf(w, { holder: alpha })), [
        ["CNTH", alpha],
      ])
      assert.deepStrictEqual(reported(yield* focusOf(w, { holder: beta })), [
        ["TRUE", beta],
      ])
      assert.deepStrictEqual(
        reported(yield* focusOf(w, { stock: code("CNTH") })),
        []
      )
      assert.deepStrictEqual(
        reported(yield* focusOf(w, { stock: code("TRUE") })),
        []
      )
      assert.deepStrictEqual(yield* found(w, "contoh"), [
        "CNTH",
        "holder and owner ALPHA CONTOH",
        "owner BETA CONTOH",
      ])
    })
  )

  it.effect("is the largest of several it repeats, wherever it is read", () =>
    Effect.gen(function* () {
      const w = yield* parsed(["CNTH", yield* naming("Beta Contoh")])
      let no = 0
      for (const [name, shares] of [
        ["ALPHA CONTOH", 600],
        ["GAMMA CONTOH", 1000],
        ["OMEGA CONTOH", 500],
      ] as const) {
        block(w, ++no, name, name, name, shares)
        block(w, ++no, "BETA CONTOH", "BETA CONTOH", name, shares)
      }
      const gamma = key("GAMMA CONTOH")
      const { owners } = yield* focusOf(w, { stock: code("CNTH") })
      assert.deepStrictEqual(
        owners?.owners.map((owner) => owner.key),
        [gamma]
      )
      assert.deepStrictEqual(reported(yield* focusOf(w, { holder: gamma })), [
        ["CNTH", gamma],
      ])
      assert.deepStrictEqual(yield* found(w, "contoh"), [
        "CNTH",
        "holder ALPHA CONTOH",
        "holder and owner GAMMA CONTOH",
        "holder OMEGA CONTOH",
      ])
    })
  )
})

describe("Holder map, searching ultimate beneficial owners", () => {
  it.effect("finds one by name, as of the day, and says what it is", () =>
    Effect.gen(function* () {
      const w = yield* parsed(
        ["AADI", fixture("aadi-2026-10")],
        ["TRUE", yield* naming("Budi Contoh")],
        ["TRUE", yield* naming("After Contoh"), correction]
      )
      assert.deepStrictEqual(yield* found(w, "meity"), ["owner MEITY SUBIANTO"])
      assert.deepStrictEqual(yield* found(w, "edwin soer"), [
        "holder and owner EDWIN SOERYADJAYA",
      ])
      assert.deepStrictEqual(yield* found(w, "budi contoh"), [])
      assert.deepStrictEqual(yield* found(w, "budi contoh", "2026-11-19"), [
        "owner BUDI CONTOH",
      ])
      assert.deepStrictEqual(yield* found(w, "meity", "2026-06-25"), [])
    })
  )

  it.effect("finds no name that isn't one person's", () =>
    Effect.gen(function* () {
      const w = yield* parsed(["EPMT", fixture("epmt-2026-10")])
      const list = yield* holderMapSearchList(undefined).pipe(
        Effect.provide(w.holdings.layer)
      )
      assert.deepStrictEqual(list.owners, [])
    })
  )
})
