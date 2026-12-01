// The Holder map's reported beneficial owners (spec apinrdw/kumora#835,
// "Links"): a stock focus's register report, each person it names once, with
// each of its rows that names them.
import type { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import type { HolderKey, Month } from "@/domain/holdings"
import type {
  HolderMapLink,
  HolderMapOwner,
  HolderMapRead,
} from "@/server/holdings/holder-map-schema"

// A row of the report that names the owner.
export interface OwnerRow extends Pick<
  HolderMapOwner,
  "code" | "direct" | "route" | "percentage"
> {
  // The stock's holder an indirect one is linked to; undefined when it is
  // linked to the stock.
  readonly through:
    | { readonly key: HolderKey; readonly name: string }
    | undefined
}

// A person a register report names as a beneficial owner.
export interface MapOwner {
  readonly key: HolderKey
  // As the report first prints it.
  readonly name: string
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
}

// The report's section; `holders` are the stock's, in either band.
export const ownerSection = Effect.fnUntraced(function* (
  { registerReport, owners }: Pick<HolderMapRead, "registerReport" | "owners">,
  holders: ReadonlyArray<HolderMapLink>
) {
  if (registerReport === undefined) return undefined
  const names = new Map(holders.map(({ holder, name }) => [holder, name]))
  const byKey = new Map<HolderKey, MapOwner & { rows: Array<OwnerRow> }>()
  for (const row of owners) {
    const owner = byKey.get(row.holder) ?? {
      key: row.holder,
      name: row.name,
      rows: [],
    }
    byKey.set(row.holder, owner)
    owner.rows.push({
      code: row.code,
      direct: row.direct,
      route: row.route,
      percentage: row.percentage,
      through:
        row.through === undefined
          ? undefined
          : { key: row.through, name: names.get(row.through) ?? row.through },
    })
  }
  return {
    period: registerReport.period,
    published: registerReport.day,
    url: registerReport.url,
    owners: [...byKey.values()],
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
