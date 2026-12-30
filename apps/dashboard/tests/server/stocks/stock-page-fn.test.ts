// The Stock page's server function, as a tab left open since an earlier
// Release calls it: with the month it shows. Goes with that input.
import { assert, it } from "@effect/vitest"
import { StockCode } from "@workspace/relay"
import { Effect } from "effect"
import { vi } from "vitest"

import type { Month } from "@/domain/holdings"
import { stockPage } from "@/server/holdings/stock-page"
import { stockPageFn } from "@/server/stocks/stocks.functions"

import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"

const db = vi.hoisted(() => ({
  read: (_code: string, _month: unknown): unknown => undefined,
}))

// TanStack Start's plugins, which make a server function callable, don't run
// in the unit tests: here one is its validator, then its handler.
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    validator: (decode: (data: unknown) => unknown) => ({
      handler:
        (handle: (call: { data: unknown }) => unknown) =>
        ({ data }: { data: unknown }) =>
          handle({ data: decode(data) }),
    }),
  }),
}))
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => new Request("https://dashboard.example"),
}))
vi.mock("cloudflare:workers", () => ({ env: {}, waitUntil: () => {} }))
// Behind the gate, which stocks.test.ts covers.
vi.mock("@/server/auth/auth", () =>
  import("effect").then(({ Layer }) => ({ Auth: { layer: Layer.empty } }))
)
vi.mock("@/server/stocks/stocks", (original) =>
  original<object>().then((views) => ({
    ...views,
    stockPageView: (_headers: Headers, code: string, month: unknown) =>
      db.read(code, month),
  }))
)

it.effect("answers an old tab the composition of the month it sends", () =>
  Effect.gen(function* () {
    const { database, layer } = memoryHoldingsDb()
    for (const month of ["2026-08-31", "2026-09-30", "2026-10-30"])
      database.exec(`
        INSERT INTO classification_month (data_date, sha256, parser_version, parsed_at)
          VALUES ('${month}', 'sha', 1, '2026-11-14T00:00:00Z');
        INSERT INTO classification_stock_month
          VALUES ('${month}', 'BBCA', 'BANK CENTRAL ASIA Tbk', 100);
        INSERT INTO classification_holding
          VALUES ('${month}', 'BBCA', 'individual', 'combined', 100)`)
    db.read = (code, month) =>
      stockPage(StockCode.make(code), month as Month | undefined).pipe(
        Effect.provide(layer)
      )
    const { composition } = yield* Effect.promise(() =>
      stockPageFn({ data: { code: "BBCA", month: "2026-09" as Month } })
    )
    assert.strictEqual(composition?.month.dataDate, "2026-09-30")
    assert.strictEqual(composition?.previous?.dataDate, "2026-08-31")
  })
)
