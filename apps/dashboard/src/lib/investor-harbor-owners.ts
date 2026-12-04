// Investor Harbor's ultimate beneficial owners (spec apinrdw/kumora#835,
// "Links"): a stock focus's register report, each person it names once, with
// each of its rows that names them.
import type { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import type { HolderKey, Month } from "@/domain/holdings"
import type {
  InvestorHarborLink,
  InvestorHarborOwner,
  InvestorHarborRead,
} from "@/server/holdings/investor-harbor-schema"

import type { Refocus } from "./investor-harbor-graph"
import { type BandFigure, bandFigureOf } from "./investor-harbor-band-figure"

// A row of the report that names the owner.
export interface OwnerRow extends Pick<
  InvestorHarborOwner,
  "code" | "direct" | "route" | "percentage"
> {
  // The stock's holder an indirect one is linked to; undefined when it is
  // linked to the stock.
  readonly through:
    | { readonly key: HolderKey; readonly name: string }
    | undefined
  // The band's figure, when it isn't the report's.
  readonly band: BandFigure | undefined
}

// A row of the report the map doesn't draw.
export interface UndrawnRow extends OwnerRow {
  // As printed.
  readonly name: string
}

// A person a register report names as an ultimate beneficial owner.
export interface MapOwner {
  readonly key: HolderKey
  // As the report first prints it.
  readonly name: string
  // The stock it is matched in alone, as the read has it: a one-word key's that
  // is none of the stock's holders, now or before.
  //
  // Decision: a one-word ultimate beneficial owner is matched within its stock
  // (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
  readonly of: StockCode | undefined
  // In its order.
  readonly rows: ReadonlyArray<OwnerRow>
}

// A stock focus's register report, as its side panel shows it.
export interface OwnerSection {
  readonly period: Month
  readonly published: WibDate
  // The PDF on IDX's site.
  readonly url: string
  // In the order the report first names them.
  readonly owners: ReadonlyArray<MapOwner>
  // In its order.
  readonly undrawn: ReadonlyArray<UndrawnRow>
}

// The search that opens an owner's own map.
export const ownerFocus = ({ key, of }: Pick<MapOwner, "key" | "of">) =>
  Effect.succeed<Refocus>(
    of === undefined ? { holder: key } : { holder: key, of }
  )

// A row of the read as the side panel shows it; `holders` are the stock's.
const rowOf = Effect.fnUntraced(function* (
  row: Omit<InvestorHarborOwner, "holder"> & {
    readonly holder: HolderKey | undefined
  },
  holders: ReadonlyMap<HolderKey, InvestorHarborLink>
) {
  const { code, direct, route, percentage, through } = row
  return {
    code,
    direct,
    route,
    percentage,
    through:
      through === undefined
        ? undefined
        : { key: through, name: holders.get(through)?.name ?? through },
    band: yield* bandFigureOf(row, holders),
  } satisfies OwnerRow as OwnerRow
})

// The owners of a report's rows, in its order. `holders` are the stock's.
export const ownersByKey = Effect.fnUntraced(function* (
  rows: ReadonlyArray<InvestorHarborOwner>,
  holders: ReadonlyMap<HolderKey, InvestorHarborLink>
) {
  const byKey = new Map<HolderKey, MapOwner & { rows: Array<OwnerRow> }>()
  for (const row of rows) {
    const owner = byKey.get(row.holder) ?? {
      key: row.holder,
      name: row.name,
      of: row.of,
      rows: [],
    }
    byKey.set(row.holder, owner)
    owner.rows.push(yield* rowOf(row, holders))
  }
  return [...byKey.values()]
})

// The report's section; `holders` are the stock's, in either band.
export const ownerSection = Effect.fnUntraced(function* (
  {
    registerReport,
    owners,
    undrawnRows,
  }: Pick<InvestorHarborRead, "registerReport" | "owners" | "undrawnRows">,
  holders: ReadonlyArray<InvestorHarborLink>
) {
  if (registerReport === undefined) return undefined
  const byHolder = new Map(holders.map((link) => [link.holder, link]))
  const undrawn: Array<UndrawnRow> = []
  for (const row of undrawnRows)
    undrawn.push({ ...(yield* rowOf(row, byHolder)), name: row.name })
  return {
    period: registerReport.period,
    published: registerReport.day,
    url: registerReport.url,
    owners: yield* ownersByKey(owners, byHolder),
    undrawn,
  } satisfies OwnerSection as OwnerSection
})

// A row's figure as the report prints it, with the % that the newer form
// leaves to its column's label.
const printed = (percentage: string) =>
  Effect.succeed(percentage.includes("%") ? percentage : `${percentage} %`)

// How a row says the owner holds the stock, and whose its figure is: the
// owner's own only when direct.
export const ownerRowText = Effect.fnUntraced(function* ({
  direct,
  route,
  percentage,
}: OwnerRow) {
  const figure =
    percentage === undefined
      ? "no readable percentage"
      : yield* printed(percentage)
  if (direct) return `Directly: ${figure}`
  const holder = route ?? "a holder it doesn't name"
  return percentage === undefined
    ? `Through ${holder}: ${figure}`
    : `Through ${holder}, which holds ${figure}`
})
