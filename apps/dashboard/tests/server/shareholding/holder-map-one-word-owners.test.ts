// A one-word ultimate beneficial owner's identity on the Holder map: whatever
// the name is to the stock whose report prints it, every part of the map
// (search, focus, hops, Off list, links) takes it for the same person.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0157-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { findFoci, pickOf } from "@/lib/holder-map-search"
import { holderMapSearchList } from "@/server/holdings/holder-map-search-list"

import {
  code,
  day,
  focusOf,
  found,
  key,
  listBlock,
  naming,
  parsed,
  type Parsed,
  readOf,
  reported,
} from "./owners-world.ts"

const RUDY = key("RUDY")
const TRUE = code("TRUE")
const PREV = "2026-11-19"

// A block of 1,000 shares, its account its own.
const block = (
  w: Parsed,
  name: string,
  holder: string,
  on?: string,
  stock = "TRUE"
) => {
  listBlock(w, stock, {
    no: 900,
    name,
    holder,
    account: name,
    shares: 1_000,
    on,
  })
}

const monthRow = (w: Parsed, stock: string, on = "2026-10-30") => {
  w.holdings.database
    .prepare(
      `INSERT INTO above_1_holding VALUES (?, ?, 999, 'ISSUER TBK', 'RUDY',
        'RUDY', NULL, 'ID', 'local', NULL, NULL, NULL, 2000000, 0, 2000000,
        200)`
    )
    .run(on, stock)
}

// A stored line of a list's: off it, or on it again.
const line = (
  w: Parsed,
  table: "above_5_move" | "above_1_move",
  on: string,
  holder: string,
  name: string,
  move: "new" | "off list" = "off list",
  stock = "TRUE"
) => {
  w.holdings.database
    .prepare(
      `INSERT INTO ${table} VALUES (?, ?, ?, 'ISSUER TBK', ?, '[]', NULL, ?,
        '[]', NULL, 600, NULL, NULL, '[]', NULL)`
    )
    .run(on, stock, holder, name, move)
}

interface State {
  readonly is: string
  readonly seed: (w: Parsed) => void
  // The holder it is in TRUE, across stocks; undefined when TRUE's alone.
  readonly holder: string | undefined
  readonly on?: string
}

const STATES: ReadonlyArray<State> = [
  { is: "nothing", seed: () => undefined, holder: undefined },
  {
    is: "an above-5% holder",
    seed: (w) => block(w, "RUDY", "RUDY"),
    holder: "RUDY",
  },
  {
    is: "a ≥1% holder",
    seed: (w) => monthRow(w, "TRUE"),
    holder: "RUDY",
  },
  {
    is: "a repeat of another holder's block",
    seed: (w) => {
      const alpha = { account: "PT ALPHA CONTOH", shares: 1_000 }
      listBlock(w, "TRUE", {
        no: 900,
        name: "PT ALPHA CONTOH",
        holder: "ALPHA CONTOH",
        ...alpha,
      })
      listBlock(w, "TRUE", { no: 901, name: "RUDY", holder: "RUDY", ...alpha })
    },
    holder: "ALPHA CONTOH",
  },
  {
    is: "off the above-5% list",
    seed: (w) => {
      block(w, "RUDY, SE", "RUDY", PREV)
      line(w, "above_5_move", "2026-11-20", "RUDY#1", "RUDY, SE")
    },
    holder: "RUDY",
  },
  {
    is: "off the above-1% list",
    seed: (w) => {
      monthRow(w, "TRUE", "2026-09-30")
      line(w, "above_1_move", "2026-10-30", "RUDY#1", "RUDY")
    },
    holder: "RUDY",
  },
  {
    is: "off the list since a day after the map's, and on it then",
    seed: (w) => {
      block(w, "RUDY", "RUDY", PREV)
      line(w, "above_5_move", "2026-11-20", "RUDY#1", "RUDY")
    },
    holder: "RUDY",
    on: PREV,
  },
  {
    is: "off the list, listed first under another name",
    seed: (w) => {
      block(w, "OTHER", "OTHER", "2026-06-25")
      block(w, "RUDY", "RUDY", PREV)
      line(w, "above_5_move", "2026-11-20", "OTHER#1", "RUDY")
    },
    holder: "RUDY",
  },
  {
    is: "off the list under another name",
    seed: (w) => {
      block(w, "RUDY", "RUDY", "2026-06-25")
      block(w, "OTHER", "OTHER", PREV)
      line(w, "above_5_move", "2026-11-20", "RUDY#1", "OTHER")
    },
    holder: undefined,
  },
  {
    is: "back on the list under another name",
    seed: (w) => {
      block(w, "RUDY", "RUDY", "2026-06-24")
      line(w, "above_5_move", "2026-06-25", "RUDY#1", "RUDY")
      line(w, "above_5_move", PREV, "RUDY#1", "OTHER", "new")
      block(w, "OTHER", "OTHER")
    },
    holder: undefined,
  },
  {
    is: "off the list, cut from the Off list by its newer leavings",
    seed: (w) => {
      block(w, "RUDY", "RUDY", "2026-06-24")
      line(w, "above_5_move", "2026-06-25", "RUDY#1", "RUDY")
      w.holdings.database.exec(`WITH RECURSIVE n(at) AS (
          SELECT 1 UNION ALL SELECT at + 1 FROM n WHERE at < 8000
        )
        INSERT INTO above_5_move
        SELECT '2026-11-20', 'TRUE', 'FORMER HOLDER ' || at || '#1', 'ISSUER',
          'FORMER HOLDER ' || at, '[]', NULL, 'off list', '[]', NULL, 600,
          NULL, NULL, '[]', NULL
        FROM n`)
    },
    holder: "RUDY",
  },
  {
    is: "off another stock's list",
    seed: (w) => {
      block(w, "RUDY", "RUDY", PREV, "NSSS")
      line(
        w,
        "above_5_move",
        "2026-11-20",
        "RUDY#1",
        "RUDY",
        "off list",
        "NSSS"
      )
    },
    holder: undefined,
  },
]

// What the name is to TRUE, and whether a Rudy holds a stock that reports
// none. A third stock's report names a Rudy that is none of its holders.
const CASES = STATES.flatMap((state) =>
  [false, true].map((holdsAnother) => ({ ...state, holdsAnother }))
)

describe("Holder map, a stock's one-word owner", () => {
  it.effect.each(CASES)(
    "is one person wherever it is read: $is there, a Rudy holding another stock: $holdsAnother",
    ({ seed, holder: named, on, holdsAnother }) =>
      Effect.gen(function* () {
        const w = yield* parsed(
          ["TRUE", yield* naming("Rudy")],
          ["BSDE", yield* naming("Rudy")]
        )
        seed(w)
        if (holdsAnother) monthRow(w, "TLKM")
        const within = named === undefined
        const holder = key(named ?? "RUDY")
        const at = on === undefined ? undefined : day(on)
        const person = within
          ? { holder: RUDY, of: TRUE }
          : { holder, of: undefined }

        // The search.
        const matches = yield* found(w, "rudy", on)
        assert.strictEqual(matches.includes("owner RUDY of TRUE"), within)
        assert.include(matches, "owner RUDY of BSDE")

        // Its stock's map and panel.
        const stock = yield* focusOf(w, { stock: TRUE, day: at })
        assert.deepStrictEqual(
          stock.owners?.owners.map(({ key: holderKey, of }) => ({
            holder: holderKey,
            of,
          })),
          [person]
        )
        assert.deepStrictEqual(reported(stock), [])
        const node = stock.graph.nodes.find(
          ({ id }) => id === `holder:${holder}`
        )
        assert.deepStrictEqual(
          node?.refocus,
          within ? { holder, of: TRUE } : { holder }
        )

        // A search match is highlighted there when it is that person.
        const list = yield* holderMapSearchList(at).pipe(
          Effect.provide(w.holdings.layer)
        )
        for (const match of yield* findFoci(list, "rudy", 50)) {
          if (match.kind === "stock") continue
          const of = match.kind === "owner" ? match.of : undefined
          const same = match.key === holder && of === person.of
          assert.deepStrictEqual(
            Object.keys(yield* pickOf(stock.graph, match, new Set())),
            [same ? "highlight" : "refocus"],
            `${match.kind} ${match.key} of ${of}`
          )
        }

        // Its own map, by its stock.
        const focus = yield* focusOf(w, { holder: RUDY, of: TRUE, day: at })
        assert.deepInclude(focus, { key: holder, of: person.of })
        assert.deepStrictEqual(reported(focus), [["TRUE", holder]])
        assert.isFalse(focus.offListCut)
        const read = yield* readOf(w, { holder: RUDY, of: TRUE, day: at })
        if (within) {
          assert.deepStrictEqual(read.links, [])
          assert.deepStrictEqual(read.offList, [])
          assert.sameMembers(
            focus.graph.nodes.map(({ id }) => id),
            ["holder:RUDY", "stock:TRUE"]
          )
          assert.notInclude(
            read.issuers.map((issuer) => issuer.code),
            code("TLKM")
          )
        } else if (holdsAnother && holder === RUDY)
          assert.include(
            read.links.map((link) => link.code),
            code("TLKM")
          )

        // And the holder's of the key, reported by no stock it isn't a holder
        // of.
        const across = yield* focusOf(w, { holder, day: at })
        assert.deepStrictEqual(
          reported(across),
          within ? [] : [["TRUE", holder]]
        )
        assert.isUndefined(across.kind === "holder" ? across.of : TRUE)
      })
  )
})

// 1,200 stocks before TRUE by code, each reporting a Rudy of its own.
const crowded = Effect.gen(function* () {
  const w = yield* parsed(["TRUE", yield* naming("Rudy")])
  w.holdings.database.exec(`
    CREATE TEMP TABLE n AS WITH RECURSIVE n(at) AS (
      SELECT 1 UNION ALL SELECT at + 1 FROM n WHERE at < 1200
    ) SELECT 'A' || printf('%04d', at) AS stock FROM n;
    INSERT INTO register_report
    SELECT stock, stock, '2026-10', '2026-11-10', '2026-11-10T03:15:00.000Z',
      '/StaticData/x.pdf', 'sha', 1, '2026-12-01T14:00:00.000Z' FROM n;
    INSERT INTO register_report_owner
    SELECT stock, 1, 'Rudy', 'RUDY', 1, NULL, '1 %', 1000, 1 FROM n;
    DROP TABLE n;`)
  return w
})

describe("Holder map, a one-word owner many stocks report", () => {
  it.effect("is reported by its own stock, whatever the others", () =>
    Effect.gen(function* () {
      const focus = yield* focusOf(yield* crowded, { holder: RUDY, of: TRUE })
      assert.strictEqual(focus.title, "Rudy")
      assert.deepStrictEqual(reported(focus), [["TRUE", RUDY]])
      assert.isFalse(focus.reportedCut)
    })
  )

  it.effect("is reported by the stocks it holds or left, whatever others", () =>
    Effect.gen(function* () {
      const w = yield* crowded
      monthRow(w, "TRUE")
      const holding = yield* focusOf(w, { holder: RUDY })
      assert.deepStrictEqual(reported(holding), [["TRUE", RUDY]])
      assert.isFalse(holding.reportedCut)
      w.holdings.database.exec(
        "DELETE FROM above_1_holding WHERE holder_key = 'RUDY'"
      )
      block(w, "RUDY", "RUDY", PREV)
      line(w, "above_5_move", "2026-11-20", "RUDY#1", "RUDY")
      const left = yield* focusOf(w, { holder: RUDY })
      assert.deepStrictEqual(reported(left), [["TRUE", RUDY]])
      assert.isFalse(left.reportedCut)
    })
  )
})
