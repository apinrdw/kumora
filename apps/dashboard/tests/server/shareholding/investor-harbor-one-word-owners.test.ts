// A one-word ultimate beneficial owner's identity on Investor Harbor: whatever
// the name is to the stock whose report prints it, every part of the map
// (search, focus, hops, Off list, links) takes it for the same person.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { findFoci, pickOf } from "@/lib/investor-harbor-search"
import { investorHarborSearchList } from "@/server/holdings/investor-harbor-search-list"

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

describe("Investor Harbor, a stock's one-word owner", () => {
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
        const list = yield* investorHarborSearchList(at).pipe(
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

describe("Investor Harbor, a one-word owner many stocks report", () => {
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

// The stock's seeded accounts at `PT CUSTODIAN`, spelled another way: a map
// names a custodian by its first spelling in view, so one that takes in another
// stock's accounts shows it there.
const spelled = (w: Parsed, stock: string, custodian: string) => {
  w.holdings.database
    .prepare(
      `UPDATE above_5_account SET custodian = ?
      WHERE stock_code = ? AND no >= 900`
    )
    .run(custodian, stock)
}

// A register report of `stock` naming a Rudy, in force.
const reportRudy = (w: Parsed, stock: string) => {
  w.holdings.database
    .prepare(
      `INSERT INTO register_report VALUES (?1, ?1, '2026-10', '2026-11-10',
        '2026-11-10T03:15:00.000Z', '/StaticData/x.pdf', 'sha', 1,
        '2026-12-01T14:00:00.000Z')`
    )
    .run(stock)
  w.holdings.database
    .prepare(
      `INSERT INTO register_report_owner
      VALUES (?, 1, 'Rudy', 'RUDY', 1, NULL, '1 %', 1000, 1)`
    )
    .run(stock)
}

// What another Rudy is to other stocks.
const ANOTHER: ReadonlyArray<{
  readonly is: string
  readonly seed: (w: Parsed) => void
}> = [
  {
    is: "an above-5% holder elsewhere",
    seed: (w) => block(w, "RUDY", "RUDY", undefined, "BSDE"),
  },
  {
    is: "an above-5% holder and an owner elsewhere",
    seed: (w) => {
      block(w, "RUDY", "RUDY", undefined, "BSDE")
      reportRudy(w, "BSDE")
    },
  },
  { is: "a ≥1% holder elsewhere", seed: (w) => monthRow(w, "BSDE") },
  {
    is: "a ≥1% holder and an owner elsewhere",
    seed: (w) => {
      monthRow(w, "BSDE")
      reportRudy(w, "BSDE")
    },
  },
  {
    is: "off another stock's above-5% list, which reports one",
    seed: (w) => {
      block(w, "RUDY", "RUDY", PREV, "BSDE")
      line(
        w,
        "above_5_move",
        "2026-11-20",
        "RUDY#1",
        "RUDY",
        "off list",
        "BSDE"
      )
      reportRudy(w, "BSDE")
    },
  },
  {
    is: "off another stock's above-1% list",
    seed: (w) => {
      monthRow(w, "BSDE", "2026-09-30")
      line(
        w,
        "above_1_move",
        "2026-10-30",
        "RUDY#1",
        "RUDY",
        "off list",
        "BSDE"
      )
    },
  },
  {
    is: "a repeat of another holder's block elsewhere",
    seed: (w) => {
      const alpha = { account: "PT ALPHA CONTOH", shares: 1_000 }
      listBlock(w, "BSDE", {
        no: 900,
        name: "PT ALPHA CONTOH",
        holder: "ALPHA CONTOH",
        ...alpha,
      })
      listBlock(w, "BSDE", { no: 901, name: "RUDY", holder: "RUDY", ...alpha })
      reportRudy(w, "BSDE")
    },
  },
  {
    is: "a holder elsewhere, at the shares of another there",
    seed: (w) => {
      block(w, "RUDY", "RUDY", undefined, "BSDE")
      listBlock(w, "BSDE", {
        no: 901,
        name: "PT ALPHA CONTOH",
        holder: "ALPHA CONTOH",
        account: "PT ALPHA CONTOH",
        shares: 1_000,
      })
      reportRudy(w, "BSDE")
    },
  },
  {
    is: "a holder of two stocks, through a custodian TRUE spells otherwise",
    seed: (w) => {
      for (const stock of ["BSDE", "TLKM"]) {
        block(w, "RUDY", "RUDY", undefined, stock)
        spelled(w, stock, "CUSTODIAN PT")
      }
      reportRudy(w, "BSDE")
    },
  },
  {
    is: "another stock's own owner, none of its holders",
    seed: (w) => reportRudy(w, "BSDE"),
  },
]

// TRUE's own holders: one at the shares of the other Rudy's blocks.
const trueOwner = Effect.gen(function* () {
  const w = yield* parsed(["TRUE", yield* naming("Rudy")])
  block(w, "PT BETA CONTOH", "BETA CONTOH")
  return w
})

describe("Investor Harbor, a one-word owner and another person of its name", () => {
  it.effect.each(ANOTHER)(
    "reads the same within its stock, with a Rudy $is",
    ({ seed }) =>
      Effect.gen(function* () {
        const w = yield* trueOwner
        const within = yield* readOf(w, { holder: RUDY, of: TRUE })
        const stock = yield* readOf(w, { stock: TRUE })
        assert.deepStrictEqual(
          within.reported.map((each) => each.code),
          [TRUE]
        )
        seed(w)
        assert.deepStrictEqual(
          yield* readOf(w, { holder: RUDY, of: TRUE }),
          within
        )
        assert.deepStrictEqual(yield* readOf(w, { stock: TRUE }), stock)
      })
  )

  it.effect.each(ANOTHER)(
    "isn't read into the other Rudy's maps: a Rudy $is",
    ({ seed }) =>
      Effect.gen(function* () {
        const w = yield* parsed()
        block(w, "PT BETA CONTOH", "BETA CONTOH")
        spelled(w, "TRUE", "CUSTODIAN PT")
        seed(w)
        const maps = [
          { holder: RUDY },
          { holder: key("ALPHA CONTOH") },
          { holder: key("BETA CONTOH") },
          { stock: code("BSDE") },
          { stock: code("TLKM") },
          { holder: RUDY, of: code("BSDE") },
        ]
        const before = yield* Effect.forEach(maps, (map) => readOf(w, map))
        reportRudy(w, "TRUE")
        for (const [at, map] of maps.entries())
          assert.deepStrictEqual(
            yield* readOf(w, map),
            before[at],
            JSON.stringify(map)
          )
      })
  )

  it.effect("names the stock it left under a name first listed otherwise", () =>
    Effect.gen(function* () {
      const w = yield* trueOwner
      block(w, "OTHER", "OTHER", "2026-06-25")
      block(w, "RUDY", "RUDY", PREV)
      line(w, "above_5_move", "2026-11-20", "OTHER#1", "RUDY")
      const read = yield* readOf(w, { holder: RUDY })
      assert.deepStrictEqual(
        read.reported.map((stock) => stock.code),
        [TRUE]
      )
      const { focus: stock } = yield* readOf(w, { stock: TRUE })
      const issuer = stock?.kind === "stock" ? stock.issuerName : undefined
      assert.isDefined(issuer)
      assert.deepStrictEqual(read.issuers, [{ code: TRUE, issuerName: issuer }])
      assert.strictEqual(
        (yield* focusOf(w, { holder: RUDY })).reported[0]?.issuerName,
        issuer
      )
    })
  )

  it.effect.each(ANOTHER)(
    "is found by its stock and no other's, with a Rudy $is",
    ({ seed }) =>
      Effect.gen(function* () {
        const w = yield* trueOwner
        seed(w)
        assert.include(yield* found(w, "rudy"), "owner RUDY of TRUE")
        const list = yield* investorHarborSearchList(undefined).pipe(
          Effect.provide(w.holdings.layer)
        )
        w.holdings.database.exec(
          "DELETE FROM register_report WHERE stock_code = 'TRUE'"
        )
        const without = yield* investorHarborSearchList(undefined).pipe(
          Effect.provide(w.holdings.layer)
        )
        assert.deepStrictEqual(
          {
            ...list,
            owners: list.owners.filter(
              (owner) => !("of" in owner && owner.of === TRUE)
            ),
          },
          without
        )
      })
  )
})
