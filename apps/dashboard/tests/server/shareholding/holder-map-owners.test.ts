// The Holder map's reported beneficial owners, through its read and view
// model: the above-5% and above-1% fixtures parsed as in holder-map.test.ts,
// and register reports listed by a fake IDX, stored by a real disclosure run
// and parsed by a real parse run into the same HoldingsDb.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { HolderKey, Month } from "@/domain/holdings"
import { holderMapView } from "@/lib/holder-map"
import { holderMapLayout, layoutInputOf } from "@/lib/holder-map-layout"
import { ownerRowText } from "@/lib/holder-map-owners"
import { holderMapRead } from "@/server/holdings/holder-map"
import { above1ParseRuns } from "@/server/shareholding/above-1-parse"

import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { pathOf, type Published } from "../disclosures/fake-idx.ts"
import { editPdf } from "../holdings/pdf-of.ts"
import {
  ADDRESS,
  fixture,
  reportOf,
  reportsWorld,
} from "../register-reports/world.ts"
import { archiveAndParse, runParse, world } from "./above-5-world.ts"

type File = Uint8Array<ArrayBuffer>
type Filed = readonly [stock: string, file: File, changes?: Partial<Published>]

// The holdings parsed, then the register reports `filed`.
const parsed = Effect.fnUntraced(function* (...filed: ReadonlyArray<Filed>) {
  const w = world({ withAbove1: true })
  yield* archiveAndParse(w, "cron-2026-11-25")
  yield* runParse(above1ParseRuns)(w, "cron-2026-11-25")
  const reports = reportsWorld(w.holdings)
  for (const [stock, file, changes] of filed)
    reports.publish(reportOf(stock, changes), file)
  yield* reports.archive()
  const { outcome } = yield* reports.parse
  assert.strictEqual(outcome, "complete")
  return w
})
type Parsed = Effect.Success<ReturnType<typeof parsed>>

const readOf = (w: Parsed, code: string, day?: string) =>
  holderMapRead({
    focus: { kind: "stock", code: StockCode.make(code) },
    day: day === undefined ? undefined : WibDate.make(day),
  }).pipe(
    Effect.provide(Layer.merge(w.holdings.layer, memoryBrokerTotalsDb().layer))
  )

const focusOf = Effect.fnUntraced(function* (
  w: Parsed,
  code: string,
  day?: string
) {
  const { focus } = yield* holderMapView(yield* readOf(w, code, day))
  assert.isDefined(focus)
  return focus
})
type Focus = Effect.Success<ReturnType<typeof focusOf>>

// The report's rows of one owner, as the side panel says them.
const rowsOf = (focus: Focus, key: string) =>
  Effect.forEach(
    focus.owners?.owners.find((owner) => owner.key === key)?.rows ?? [],
    ownerRowText
  )

// The links of the owners, with each figure as printed.
const ownerLinks = ({ graph }: Focus) =>
  graph.links.flatMap(({ kind, source, target, owner }) =>
    kind === "owner"
      ? [[source, target, owner?.map(({ percentage }) => percentage)]]
      : []
  )

const nodeOf = ({ graph }: Focus, key: string) =>
  graph.nodes.find(({ id }) => id === `holder:${key}`)

const ASI = "holder:ADARO INVESTMENTS STRATEGIC"
const ALAMTRI = "holder:ALAMTRI INDONESIA RESOURCES"

// BYAN's report, its one direct owner named `name` instead.
const naming = (name: string) =>
  editPdf(fixture("byan-2026-10"), (content) =>
    content.replaceAll("(Dato' DR. Low Tuck Kwong)", `(${name})`)
  )

// EMAS's report, its first route printed as two lines, `first` and `second`.
const routed = (first: string, second: string) =>
  editPdf(fixture("emas-2026-10"), (content) =>
    content
      .replaceAll("(PT MERDEKA)", `(${first})`)
      .replaceAll("(COPPER GOLD)", `(${second})`)
  )

const aadi = parsed(["AADI", fixture("aadi-2026-10")])

describe("Holder map, reported beneficial owners", () => {
  it.effect(
    "draws an owner with no 1% stake, at the end of each of its routes",
    () =>
      Effect.gen(function* () {
        const focus = yield* focusOf(yield* aadi, "AADI")
        const meity = nodeOf(focus, "MEITY SUBIANTO")
        assert.deepInclude(meity, {
          kind: "holder",
          name: "Meity Subianto",
          band: undefined,
          holding: undefined,
          stakeHundredths: undefined,
          shares: undefined,
          value: undefined,
          move: undefined,
        })
        assert.deepStrictEqual(meity?.refocus, {
          holder: HolderKey.make("MEITY SUBIANTO"),
        })
        assert.deepStrictEqual(
          ownerLinks(focus).filter(([source]) => source === meity?.id),
          [
            ["holder:MEITY SUBIANTO", ASI, ["41,096 %"]],
            // Printed short of INDONESIA TBK PT.
            ["holder:MEITY SUBIANTO", ALAMTRI, ["15,372 %"]],
            [
              "holder:MEITY SUBIANTO",
              "holder:CAPITAL INVESTAMA PERSADA",
              ["1,54 %"],
            ],
            // Through two that hold under 1%, and directly.
            [
              "holder:MEITY SUBIANTO",
              "stock:AADI",
              ["0,24 %", "0,032 %", "0,706 %"],
            ],
          ]
        )
        assert.deepStrictEqual(yield* rowsOf(focus, "MEITY SUBIANTO"), [
          "Through PT Adaro Strategic Investments, which holds 41,096 %",
          "Through PT Alamtri Resources, which holds 15,372 %",
          "Through PT Persada Capital Investama, which holds 1,54 %",
          "Through PT Tri Nur Cakrawala, which holds 0,24 %",
          "Through PT Pandu Alam Persada, which holds 0,032 %",
          "Directly: 0,706 %",
        ])
      })
  )

  it.effect("links an owner that is none of the stock's holders to it", () =>
    Effect.gen(function* () {
      const w = yield* parsed(["TRUE", yield* naming("Budi Contoh")])
      const focus = yield* focusOf(w, "TRUE")
      assert.deepStrictEqual(ownerLinks(focus), [
        ["holder:BUDI CONTOH", "stock:TRUE", ["30,31 %"]],
      ])
    })
  )

  it.effect("marks an owner that is a holder, its holding link unchanged", () =>
    Effect.gen(function* () {
      const without = yield* focusOf(yield* parsed(), "AADI")
      const focus = yield* focusOf(yield* aadi, "AADI")
      // The report prints `Edwin Soeryadjaya*` once and unmarked once.
      const id = "EDWIN SOERYADJAYA"
      const { owner: rows, ...node } = nodeOf(focus, id) ?? {}
      const { owner: none, ...before } = nodeOf(without, id) ?? {}
      assert.deepStrictEqual(node, before)
      assert.isUndefined(none)
      assert.deepStrictEqual(
        rows?.map(({ percentage }) => percentage),
        ["41,096 %", "15,372 %", "4,378 %", "3,518 %"]
      )
      const held = `stock:AADI->holder:${id}`
      const linkOf = ({ graph }: Focus) =>
        graph.links.find((link) => link.id === held)
      assert.deepStrictEqual(linkOf(focus), linkOf(without))
      // And none to the stock it holds already.
      assert.deepStrictEqual(
        ownerLinks(focus).flatMap(([source, target]) =>
          source === `holder:${id}` ? [target] : []
        ),
        [ASI, ALAMTRI, "holder:INVESTAMA SARATOGA SEDAYA"]
      )
    })
  )

  it.effect("links a cut route to the one holder that fits it", () =>
    Effect.gen(function* () {
      // Two holders' names start with ASIA ARGENTUM ASSETS.
      const [one, several, none] = [
        yield* routed("ASIA ARGENTUM", "ASSETS HONG"),
        yield* routed("ASIA ARGENTUM", "ASSETS"),
        // Not on a word's end.
        yield* routed("ASIA ARGENTUM", "ASSETS HON"),
      ]
      const linked = Effect.fnUntraced(function* (file: File) {
        const focus = yield* focusOf(yield* parsed(["CPGT", file]), "CPGT")
        return {
          ends: ownerLinks(focus).flatMap(([source, target]) =>
            source === "holder:KARTONO WINATO" ? [target] : []
          ),
          rows: yield* rowsOf(focus, "KARTONO WINATO"),
        }
      })
      assert.deepStrictEqual(yield* linked(one), {
        ends: ["stock:CPGT", "holder:ARGENTUM ASIA ASSETS HONG KONG LIMITED"],
        rows: [
          "Directly: 3,608 %",
          "Through ASIA ARGENTUM ASSETS HONG, which holds 64,868 %",
        ],
      })
      assert.deepStrictEqual(yield* linked(several), {
        ends: ["stock:CPGT"],
        rows: [
          "Directly: 3,608 %",
          "Through ASIA ARGENTUM ASSETS, which holds 64,868 %",
        ],
      })
      assert.deepStrictEqual(yield* linked(none), {
        ends: ["stock:CPGT"],
        rows: [
          "Directly: 3,608 %",
          "Through ASIA ARGENTUM ASSETS HON, which holds 64,868 %",
        ],
      })
    })
  )

  it.effect("keeps an owner's links weightless, and sums nothing", () =>
    Effect.gen(function* () {
      const { graph } = yield* focusOf(yield* aadi, "AADI")
      const links = graph.links.filter(({ kind }) => kind === "owner")
      // 12 owners through 41.096%, all as printed.
      assert.isAbove(links.length, 20)
      for (const link of links)
        assert.deepInclude(link, {
          band: undefined,
          stakeHundredths: 0,
          width: links[0]?.width,
        })
    })
  )

  it.effect("changes no band, total, move, hop, custodian or Off list", () =>
    Effect.gen(function* () {
      const without = yield* parsed()
      const withReports = yield* parsed(
        ["AADI", fixture("aadi-2026-10")],
        ["TRUE", yield* naming("Vincent Yo"), { files: ["true.pdf"] }]
      )
      for (const code of ["AADI", "TRUE"]) {
        const { registerReport, owners, ...read } = yield* readOf(
          withReports,
          code
        )
        const plain = yield* readOf(without, code)
        assert.isDefined(registerReport)
        assert.isNotEmpty(owners)
        assert.deepStrictEqual(
          { ...read, registerReport: undefined, owners: [] },
          plain
        )
        const focus = yield* focusOf(withReports, code)
        const bare = yield* focusOf(without, code)
        for (const part of [
          "bands",
          "beyond",
          "custodians",
          "offList",
          "offListCut",
        ] as const)
          assert.deepStrictEqual(focus[part], bare[part])
        // Every other node is as big as it was.
        for (const node of bare.graph.nodes)
          assert.deepInclude(
            focus.graph.nodes.find(({ id }) => id === node.id),
            { radius: node.radius, stakeHundredths: node.stakeHundredths }
          )
      }
    })
  )

  it.effect("marks an Off list holder that is still an owner", () =>
    Effect.gen(function* () {
      const w = yield* parsed(["TRUE", yield* naming("DJONI")])
      const focus = yield* focusOf(w, "TRUE")
      assert.deepInclude(nodeOf(focus, "DJONI"), {
        offList: true,
        band: "1%",
      })
      assert.isDefined(nodeOf(focus, "DJONI")?.owner)
      assert.deepStrictEqual(ownerLinks(focus), [
        ["holder:DJONI", "stock:TRUE", ["30,31 %"]],
      ])
    })
  )

  it.effect(
    "draws an owner a repeat block folds as the holder it repeats",
    () =>
      Effect.gen(function* () {
        const w = yield* parsed(["CNTH", yield* naming("Beta Contoh")])
        const { database } = w.holdings
        for (const [no, name, key] of [
          [1, "PT ALPHA", "ALPHA"],
          [2, "BETA CONTOH", "BETA CONTOH"],
        ] as const) {
          database
            .prepare(
              `INSERT INTO above_5_holder VALUES ('2026-11-20', 'CNTH', ?,
              'CONTOH TBK', ?, ?, 1000, 1000)`
            )
            .run(no, name, key)
          database
            .prepare(
              `INSERT INTO above_5_account VALUES ('2026-11-20', 'CNTH', ?, 1,
              'PT CUSTODIAN', 'PT ALPHA', 'local', NULL, NULL, 1000)`
            )
            .run(no)
        }
        const focus = yield* focusOf(w, "CNTH")
        assert.deepStrictEqual(
          focus.owners?.owners.map(({ key, name }) => [key, name]),
          [["ALPHA", "Beta Contoh"]]
        )
        assert.isDefined(nodeOf(focus, "ALPHA")?.owner)
        assert.deepStrictEqual(ownerLinks(focus), [])
      })
  )

  it.effect("draws no row that names no single person", () =>
    Effect.gen(function* () {
      const w = yield* parsed(["EPMT", fixture("epmt-2026-10")])
      const focus = yield* focusOf(w, "EPMT")
      assert.deepStrictEqual(focus.owners?.owners, [])
      assert.deepStrictEqual(ownerLinks(focus), [])
    })
  )

  it.effect("shows no figure for a percentage that is none", () =>
    Effect.gen(function* () {
      const w = yield* parsed(["AMMN", fixture("ammn-2026-10")])
      assert.deepStrictEqual(
        yield* rowsOf(yield* focusOf(w, "AMMN"), "AGOES PROJOSASMITO"),
        ["Directly: no readable percentage"]
      )
    })
  )

  it.effect(
    "lays an owner with no stake outside the rings, moving no holder",
    () =>
      Effect.gen(function* () {
        const laidOut = Effect.fnUntraced(function* (focus: Focus) {
          const { input } = yield* layoutInputOf(focus.graph)
          return yield* holderMapLayout(input)
        })
        const focus = yield* focusOf(yield* aadi, "AADI")
        const { positions, rings } = yield* laidOut(focus)
        const meity = positions["holder:MEITY SUBIANTO"]
        assert.isAbove(
          Math.hypot(meity?.x ?? 0, meity?.y ?? 0),
          Math.max(...rings.map(({ radius }) => radius))
        )
        const before = yield* laidOut(yield* focusOf(yield* parsed(), "AADI"))
        assert.deepStrictEqual(rings, before.rings)
        for (const { holders } of focus.bands)
          for (const { holder } of holders)
            assert.deepStrictEqual(
              positions[`holder:${holder}`],
              before.positions[`holder:${holder}`]
            )
      })
  )

  it.effect("reads no address", () =>
    Effect.gen(function* () {
      const read = yield* readOf(yield* aadi, "AADI")
      assert.notInclude(JSON.stringify(read), ADDRESS)
    })
  )
})

describe("Holder map, the register report as of a day", () => {
  const correction = {
    stamp: "20261120090000",
    number: "E009/CORRECTION",
    files: ["correction.pdf"],
  }

  // As of each day, the report's publish day and its owners.
  const asOf = (w: Parsed, code: string, ...days: ReadonlyArray<string>) =>
    Effect.forEach(
      days,
      Effect.fnUntraced(function* (day) {
        const { owners } = yield* focusOf(w, code, day)
        return owners === undefined
          ? "none"
          : [
              owners.period,
              owners.published,
              ...owners.owners.map(({ name }) => name),
            ].join(" ")
      })
    )

  it.effect("is dated, and linked on IDX's site", () =>
    Effect.gen(function* () {
      const { owners } = yield* focusOf(yield* aadi, "AADI")
      assert.deepInclude(owners, {
        period: Month.make("2026-10"),
        published: WibDate.make("2026-11-10"),
        url: `https://www.idx.id${pathOf("aadi.pdf")}`,
      })
    })
  )

  it.effect("counts a correction from its own publish day", () =>
    Effect.gen(function* () {
      const w = yield* parsed(
        ["TRUE", yield* naming("Before Contoh")],
        ["TRUE", yield* naming("After Contoh"), correction]
      )
      assert.deepStrictEqual(
        yield* asOf(w, "TRUE", "2026-06-25", "2026-11-19", "2026-11-20"),
        [
          // Before any.
          "none",
          "2026-10 2026-11-10 Before Contoh",
          "2026-10 2026-11-20 After Contoh",
        ]
      )
    })
  )

  it.effect("is the newest period's, whatever was published since", () =>
    Effect.gen(function* () {
      const september = yield* editPdf(
        yield* naming("September Contoh"),
        (content) => content.replaceAll("Oktober -", "September -")
      )
      const w = yield* parsed(
        ["TRUE", yield* naming("October Contoh")],
        ["TRUE", september, correction]
      )
      assert.deepStrictEqual(yield* asOf(w, "TRUE", "2026-11-20"), [
        "2026-10 2026-11-10 October Contoh",
      ])
    })
  )

  it.effect("has none on a day with no above-5% report", () =>
    Effect.gen(function* () {
      const w = yield* aadi
      assert.deepStrictEqual(yield* asOf(w, "AADI", "2026-11-21"), ["none"])
    })
  )

  it.effect("is read for a stock focus alone", () =>
    Effect.gen(function* () {
      const w = yield* aadi
      const read = yield* holderMapRead({
        focus: { kind: "holder", key: HolderKey.make("EDWIN SOERYADJAYA") },
        day: undefined,
      }).pipe(
        Effect.provide(
          Layer.merge(w.holdings.layer, memoryBrokerTotalsDb().layer)
        )
      )
      assert.isUndefined(read.registerReport)
      assert.deepStrictEqual(read.owners, [])
    })
  )
})
