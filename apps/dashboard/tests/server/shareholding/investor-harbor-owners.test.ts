// Investor Harbor's ultimate beneficial owners, through its read and view
// model: the above-5% and above-1% fixtures parsed as in investor-harbor.test.ts,
// and register reports listed by a fake IDX, stored by a real disclosure run
// and parsed by a real parse run into the same HoldingsDb.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { CustodianId, HolderKey, Month } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import {
  investorHarborLayout,
  layoutInputOf,
} from "@/lib/investor-harbor-layout"
import { ownerRowText } from "@/lib/investor-harbor-owners"
import { holderKey } from "@/server/holdings/holder-key"
import { investorHarborRead } from "@/server/holdings/investor-harbor"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { pathOf } from "../disclosures/fake-idx.ts"
import { editPdf } from "../holdings/pdf-of.ts"
import { ADDRESS, fixture } from "../register-reports/world.ts"
import { type File, naming, parsed, type Parsed } from "./owners-world.ts"

const readOf = (w: Parsed, code: string, day?: string) =>
  investorHarborRead(
    {
      focus: { kind: "stock", code: StockCode.make(code) },
    },
    day === undefined ? undefined : WibDate.make(day)
  ).pipe(
    Effect.provide(
      Layer.mergeAll(
        w.holdings.layer,
        memoryBrokerTotalsDb().layer,
        memoryArchiveDb().layer
      )
    )
  )

const focusOf = Effect.fnUntraced(function* (
  w: Parsed,
  code: string,
  day?: string
) {
  const { focus } = yield* investorHarborView(yield* readOf(w, code, day))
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

// EMAS's report, its first route printed as two lines, `first` and `second`.
const routed = (first: string, second: string) =>
  editPdf(fixture("emas-2026-10"), (content) =>
    content
      .replaceAll("(PT MERDEKA)", `(${first})`)
      .replaceAll("(COPPER GOLD)", `(${second})`)
  )

const aadi = parsed(["AADI", fixture("aadi-2026-10")])

describe("Investor Harbor, ultimate beneficial owners", () => {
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
    "circles an owner with no stake round what it is reported through, every holder on its band's ring",
    () =>
      Effect.gen(function* () {
        const focus = yield* focusOf(yield* aadi, "AADI")
        const { input } = yield* layoutInputOf(focus.graph)
        const { positions, rings, orbits } = yield* investorHarborLayout(input)
        const meity = "holder:MEITY SUBIANTO"
        const at = positions[meity] ?? { x: NaN, y: NaN }
        const ends = focus.graph.links
          .filter(
            ({ kind, source, target }) =>
              kind === "owner" && (source === meity || target === meity)
          )
          .map(({ source, target }) => (source === meity ? target : source))
        const hub = orbits.find(({ hub: id, radius }) => {
          const centre = positions[id] ?? { x: NaN, y: NaN }
          return (
            Math.abs(Math.hypot(at.x - centre.x, at.y - centre.y) - radius) <
            1e-6
          )
        })?.hub
        assert.include(ends, hub)
        for (const { band, holders } of focus.bands)
          for (const { holder } of holders) {
            const place = positions[`holder:${holder}`] ?? { x: NaN, y: NaN }
            const away = Math.hypot(place.x, place.y)
            assert.isTrue(
              rings.some(
                ({ ring, radius }) =>
                  ring === band && Math.abs(radius - away) < 1e-6
              ),
              holder
            )
          }
      })
  )

  it.effect("reads no address", () =>
    Effect.gen(function* () {
      const read = yield* readOf(yield* aadi, "AADI")
      assert.notInclude(JSON.stringify(read), ADDRESS)
    })
  )
})

describe("Investor Harbor, what a register report doesn't draw", () => {
  // The rows listed and not drawn, as the side panel says them.
  const undrawnOf = Effect.fnUntraced(function* (name: string, file?: File) {
    const code = name.slice(0, 4).toUpperCase()
    const focus = yield* focusOf(
      yield* parsed([code, file ?? fixture(name)]),
      code
    )
    assert.deepStrictEqual(focus.owners?.owners, [])
    assert.deepStrictEqual(ownerLinks(focus), [])
    assert.deepStrictEqual(focus.ownerNotes, [])
    return yield* Effect.forEach(
      focus.owners?.undrawn ?? [],
      Effect.fnUntraced(function* (row) {
        return [row.name, yield* ownerRowText(row)]
      })
    )
  })

  it.effect(
    "lists each row that names no single person, as printed",
    () =>
      Effect.gen(function* () {
        const listed: Array<unknown> = []
        for (const name of [
          "nrca-2026-10",
          "bisi-2026-10",
          "tlkm-2026-10",
          "asii-2026-10",
          "kpig-2026-10-browser",
          "epmt-2026-10",
        ])
          listed.push([name.slice(0, 4), ...(yield* undrawnOf(name))])
        for (const [code, name] of [
          ["cpgt", "PT Contoh Abadi"],
          // Several people.
          ["true", "Rustiyan Oen, Santoso Oen"],
        ] as const)
          listed.push([code, ...(yield* undrawnOf(code, yield* naming(name)))])
        const unnamed = "Through a holder it doesn't name"
        assert.deepStrictEqual(listed, [
          // The public.
          [
            "nrca",
            [
              "Masyarakat (Pemegang Saham dari PT Surya Semesta Internusa Tbk)",
              `${unnamed}: no readable percentage`,
            ],
          ],
          // A family.
          ["bisi", ["Keluarga Jiaravanon", `${unnamed}, which holds 0 %`]],
          // The state.
          [
            "tlkm",
            ["Negara Republik Indonesia melalui BP BUMN", "Directly: 0,521 %"],
          ],
          // A pointer.
          [
            "asii",
            [
              "Mohon merujuk pada 'Informasi Lain' bagian Pemilik Manfaat Perseroan",
              `${unnamed}, which holds 0 %`,
            ],
          ],
          // A company's officer.
          [
            "kpig",
            [
              "Henry Suparman - Direktur PT MNC Asia Holding Tbk selaku Pemegang Saham dari Perseroan",
              "Through PT MNC Asia Holding Tbk, which holds 11,99 %",
            ],
          ],
          // A company with the people behind it.
          [
            "epmt",
            [
              "PT Gira Sole Prima: Rustiyan Oen, Santoso Oen",
              `${unnamed}, which holds 10 %`,
            ],
            [
              "PT Santa Seha Sanadi: Poppy Hadiman Setiawan",
              `${unnamed}, which holds 10 %`,
            ],
            [
              "PT Diptanala Bahana: Gerda Veronica",
              `${unnamed}, which holds 9 %`,
            ],
            [
              "PT Lucasta Murni Cemerlang: Dra. Maria Karmila",
              `${unnamed}, which holds 9 %`,
            ],
            [
              "PT Ladang Ira Panen: Drg. Theresia Harsini Setiady",
              `${unnamed}, which holds 10 %`,
            ],
            [
              "PT Bina Arta Charisma: F.B Aryanto",
              `${unnamed}, which holds 8 %`,
            ],
          ],
          ["cpgt", ["PT Contoh Abadi", "Directly: 30,31 %"]],
          ["true", ["Rustiyan Oen, Santoso Oen", "Directly: 30,31 %"]],
        ])
      }),
    // Eight stocks' maps, 2 to 3 s on a busy machine.
    { timeout: 10_000 }
  )

  it.effect("lists a row beside the owners drawn, each once", () =>
    Effect.gen(function* () {
      const file = yield* editPdf(fixture("bbca-2026-04"), (content) =>
        content.replace("(Bambang Hartono)", "(Keluarga Hartono)")
      )
      const focus = yield* focusOf(yield* parsed(["BBCA", file]), "BBCA")
      assert.deepStrictEqual(
        focus.owners?.owners.map(({ name, rows }) => [name, rows.length]),
        [
          ["Robert Budi Hartono", 2],
          ["Bambang Hartono", 1],
        ]
      )
      assert.deepStrictEqual(
        focus.owners?.undrawn.map(({ name }) => name),
        ["Keluarga Hartono"]
      )
    })
  )

  it.effect("flags a percentage that is none, and reads no figure of it", () =>
    Effect.gen(function* () {
      const w = yield* parsed(["AMMN", fixture("ammn-2026-10")])
      const focus = yield* focusOf(w, "AMMN")
      const [row] = focus.owners?.owners[0]?.rows ?? []
      assert.deepInclude(row, { percentage: undefined, band: undefined })
      assert.notInclude(JSON.stringify(yield* readOf(w, "AMMN")), "289.179")
    })
  )

  // `name` holds 8.3% of BYAN in the 5% band, as Low Tuck Kwong.
  const heldAt830 = Effect.fnUntraced(function* (file: File, name: string) {
    const w = yield* parsed(["BYAN", file])
    w.holdings.database
      .prepare(
        `INSERT INTO above_5_holder VALUES ('2026-11-20', 'BYAN', 1,
        'BAYAN RESOURCES Tbk', ?, ?, 1000, 830)`
      )
      .run(name, name)
    w.holdings.database.exec(
      `INSERT INTO above_5_account VALUES ('2026-11-20', 'BYAN', 1, 1,
      'PT CUSTODIAN', 'HOLDER', 'local', NULL, NULL, 1000)`
    )
    return w
  })

  it.effect("shows the band's figure beside one that differs", () =>
    Effect.gen(function* () {
      const key = yield* holderKey("LOW TUCK KWONG")
      const w = yield* heldAt830(fixture("byan-2026-10"), key)
      const focus = yield* focusOf(w, "BYAN")
      assert.deepStrictEqual(
        focus.owners?.owners[0]?.rows.map(({ percentage, band }) => [
          percentage,
          band,
        ]),
        [["30,31 %", { band: "5%", percentageHundredths: 830 }]]
      )
      // And draws by it.
      assert.deepInclude(nodeOf(focus, key), { stakeHundredths: 830 })
      assert.strictEqual(focus.bands[0]?.totalHundredths, 830)
    })
  )

  it.effect("shows it of an undrawn row that names a holder", () =>
    Effect.gen(function* () {
      const w = yield* heldAt830(
        yield* naming("PT Bayan Contoh"),
        yield* holderKey("PT Bayan Contoh")
      )
      assert.deepStrictEqual(
        (yield* focusOf(w, "BYAN")).owners?.undrawn.map(({ band }) => band),
        [{ band: "5%", percentageHundredths: 830 }]
      )
    })
  )

  it.effect("shows none of one that is the same, or of no holder", () =>
    Effect.gen(function* () {
      const { owners } = yield* focusOf(yield* aadi, "AADI")
      const rows = owners?.owners.flatMap((owner) => owner.rows) ?? []
      // 41.096% and 15.372%, of holders the 5% band has at two decimals.
      for (const percentage of ["41,096 %", "15,372 %", "5,83 %"])
        assert.include(
          rows.map((row) => row.percentage),
          percentage
        )
      for (const { band } of rows) assert.isUndefined(band)
    })
  )
})

describe("Investor Harbor, a register report that isn't there", () => {
  const unreadable = editPdf(fixture("byan-2026-10"), (content) =>
    content.replaceAll("(Alamat)", "(Domisili)")
  )
  const correction = {
    stamp: "20261120090000",
    number: "E009/CORRECTION",
    files: ["correction.pdf"],
  }
  // As of each day, what the panel says and whose report is shown.
  const notesOf = (w: Parsed, code: string, ...days: ReadonlyArray<string>) =>
    Effect.forEach(
      days,
      Effect.fnUntraced(function* (day) {
        const { owners, ownerNotes } = yield* focusOf(w, code, day)
        return [owners?.owners.map(({ name }) => name), ...ownerNotes]
      })
    )

  const NONE = (day: string) =>
    `No register report of TRUE is parsed on or before ${day}, so its ultimate beneficial owners aren't known.`

  it.effect("is none by the day", () =>
    Effect.gen(function* () {
      const w = yield* parsed(["TRUE", yield* naming("Budi Contoh")])
      assert.deepStrictEqual(
        yield* notesOf(w, "TRUE", "2026-06-25", "2026-11-19"),
        [[undefined, NONE("25 Jun 2026")], [["Budi Contoh"]]]
      )
    })
  )

  it.effect("is an empty table", () =>
    Effect.gen(function* () {
      const w = yield* parsed(["BTEL", fixture("btel-2026-10")])
      assert.deepStrictEqual(yield* notesOf(w, "BTEL", "2026-11-20"), [
        [
          [],
          "The register report's table is empty: it names no ultimate beneficial owner.",
        ],
      ])
    })
  )

  it.effect("is one that couldn't be read, from its publish day", () =>
    Effect.gen(function* () {
      const w = yield* parsed(["TRUE", yield* unreadable])
      assert.deepStrictEqual(
        yield* notesOf(w, "TRUE", "2026-06-25", "2026-11-20"),
        [
          [undefined, NONE("25 Jun 2026")],
          [
            undefined,
            "TRUE's register report for Oct 2026, published 10 Nov 2026, couldn't be read, so its ultimate beneficial owners aren't known.",
          ],
        ]
      )
    })
  )

  it.effect("is one of no readable month", () =>
    Effect.gen(function* () {
      const w = yield* parsed([
        "TRUE",
        new TextEncoder().encode("<!DOCTYPE html>"),
      ])
      assert.deepStrictEqual(yield* notesOf(w, "TRUE", "2026-11-20"), [
        [
          undefined,
          "TRUE's register report, published 10 Nov 2026, couldn't be read, so its ultimate beneficial owners aren't known.",
        ],
      ])
    })
  )

  it.effect(
    "is a correction that couldn't be read, over the report it corrects",
    () =>
      Effect.gen(function* () {
        const w = yield* parsed(
          ["TRUE", yield* naming("Budi Contoh")],
          ["TRUE", yield* unreadable, correction]
        )
        assert.deepStrictEqual(
          yield* notesOf(w, "TRUE", "2026-11-19", "2026-11-20"),
          [
            [["Budi Contoh"]],
            [
              ["Budi Contoh"],
              "TRUE's register report for Oct 2026, published 20 Nov 2026, couldn't be read, so an earlier one is shown.",
            ],
          ]
        )
      })
  )

  it.effect("is not one that a later report of the month replaces", () =>
    Effect.gen(function* () {
      const w = yield* parsed(
        ["TRUE", yield* unreadable],
        ["TRUE", yield* naming("Budi Contoh"), correction]
      )
      assert.deepStrictEqual(yield* notesOf(w, "TRUE", "2026-11-20"), [
        [["Budi Contoh"]],
      ])
    })
  )

  it.effect("is not one of an older month published since", () =>
    Effect.gen(function* () {
      const september = yield* editPdf(yield* unreadable, (content) =>
        content.replaceAll("Oktober -", "September -")
      )
      const w = yield* parsed(
        ["TRUE", yield* naming("Budi Contoh")],
        ["TRUE", september, correction]
      )
      assert.deepStrictEqual(yield* notesOf(w, "TRUE", "2026-11-20"), [
        [["Budi Contoh"]],
      ])
    })
  )

  it.effect("is not hidden by one that says a month yet to come", () =>
    Effect.gen(function* () {
      const future = yield* editPdf(yield* naming("Budi Contoh"), (content) =>
        content.replaceAll("Oktober -", "Desember -")
      )
      const w = yield* parsed(
        ["TRUE", future],
        ["TRUE", yield* naming("Budi Contoh"), correction]
      )
      assert.deepStrictEqual(
        yield* notesOf(w, "TRUE", "2026-11-19", "2026-11-20"),
        [
          [
            undefined,
            "TRUE's register report, published 10 Nov 2026, couldn't be read, so its ultimate beneficial owners aren't known.",
          ],
          [["Budi Contoh"]],
        ]
      )
    })
  )

  it.effect("is not one whose earlier rows are kept", () =>
    Effect.gen(function* () {
      const w = yield* parsed(["TRUE", yield* naming("Budi Contoh")])
      w.holdings.database.exec(
        "UPDATE register_report_read SET outcome = 'failed'"
      )
      assert.deepStrictEqual(yield* notesOf(w, "TRUE", "2026-11-20"), [
        [["Budi Contoh"]],
      ])
    })
  )

  it.effect("is said of a stock focus alone, on a day drawn", () =>
    Effect.gen(function* () {
      const w = yield* parsed()
      // No above-5% report is parsed of it.
      assert.deepStrictEqual(yield* notesOf(w, "TRUE", "2026-11-21"), [
        [undefined],
      ])
      const read = yield* investorHarborRead({
        focus: { kind: "holder", key: HolderKey.make("DJONI") },
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            w.holdings.layer,
            memoryBrokerTotalsDb().layer,
            memoryArchiveDb().layer
          )
        )
      )
      const { focus } = yield* investorHarborView(read)
      assert.deepStrictEqual(focus?.ownerNotes, [])
    })
  )

  it.effect("is read through its index", () =>
    Effect.gen(function* () {
      const w = yield* parsed()
      const plan = w.holdings.database
        .prepare(
          `EXPLAIN QUERY PLAN SELECT day FROM register_report_read
          WHERE stock_code = ?1 AND outcome = 'failed' AND day <= ?2`
        )
        .all("TRUE", "2026-11-20")
      assert.include(
        JSON.stringify(plan),
        "register_report_read_failed_by_stock"
      )
    })
  )
})

describe("Investor Harbor, the register report as of a day", () => {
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
      const read = yield* investorHarborRead({
        focus: { kind: "holder", key: HolderKey.make("EDWIN SOERYADJAYA") },
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            w.holdings.layer,
            memoryBrokerTotalsDb().layer,
            memoryArchiveDb().layer
          )
        )
      )
      assert.isUndefined(read.registerReport)
      assert.deepStrictEqual(read.owners, [])
    })
  )
})

// The rows a holder, an account, a month's holding or a stored line is in.
const LISTS = [
  "above_5_holder",
  "above_5_account",
  "above_5_move",
  "above_1_holding",
  "above_1_move",
]

// The steps of `sql`'s query plan that read a list, under its name or an alias,
// by nothing but its day: a whole day or month of it, or all of it.
const wholeDays = (w: Parsed, sql: string) => {
  const lists = new Set(LISTS)
  for (const [, alias = ""] of sql.matchAll(/\babove_[15]_\w+ AS (\w+)/g))
    lists.add(alias)
  return w.holdings.database
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all()
    .flatMap(({ detail }) => {
      const step = String(detail)
      const [, list = ""] = /^(?:SCAN|SEARCH) (\w+)/.exec(step) ?? []
      const by = [...step.matchAll(/(\w+)[=<>]+\?/g)].map(
        ([, column]) => column
      )
      return lists.has(list) && by.every((column) => column === "data_date")
        ? [step]
        : []
    })
}

// Each statement the map of `focus` runs, by what it reads whole days of.
const wholeDaysOf = Effect.fnUntraced(function* (
  w: Parsed,
  focus: NonNullable<Parameters<typeof investorHarborRead>[0]["focus"]>
) {
  w.holdings.statements.length = 0
  yield* investorHarborRead({ focus }).pipe(
    Effect.provide(
      Layer.mergeAll(
        w.holdings.layer,
        memoryBrokerTotalsDb().layer,
        memoryArchiveDb().layer
      )
    )
  )
  const statements = [...w.holdings.statements]
  assert.isAbove(statements.length, 1)
  return statements.flatMap(({ sql }) => {
    const steps = wholeDays(w, sql)
    return steps.length === 0 ? [] : [{ sql, steps }]
  })
})

describe("Investor Harbor's statements", () => {
  for (const [title, focus] of [
    ["a stock", { kind: "stock", code: StockCode.make("AADI") }],
    ["a holder", { kind: "holder", key: HolderKey.make("MEITY SUBIANTO") }],
    [
      "a stock's own owner",
      {
        kind: "holder",
        key: HolderKey.make("DJONI"),
        of: StockCode.make("AADI"),
      },
    ],
  ] as const)
    it.effect(`read no list by its day alone around ${title}`, () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* wholeDaysOf(yield* aadi, focus), [])
      })
    )

  it.effect(
    "read no list by its day alone around a custodian, but the accounts its spellings are among",
    () =>
      Effect.gen(function* () {
        const read = yield* wholeDaysOf(yield* aadi, {
          kind: "custodian",
          id: CustodianId.make("ZP"),
        })
        assert.deepStrictEqual(
          read.map(({ steps }) => steps),
          [["SEARCH above_5_account USING PRIMARY KEY (data_date=?)"]]
        )
        assert.include(read[0]?.sql, "SELECT DISTINCT custodian")
      })
  )
})
