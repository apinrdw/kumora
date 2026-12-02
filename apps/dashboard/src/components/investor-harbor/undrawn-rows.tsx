// The rows of a stock's register report the map doesn't draw (spec
// apinrdw/kumora#835, user stories 17 and 18).
import { BoundedRows } from "@/components/k/bounded-rows"
import type { UndrawnRow } from "@/lib/investor-harbor-owners"

import { OwnerRows } from "./owner-rows"

export function UndrawnRows({
  rows,
  others,
}: {
  rows: ReadonlyArray<UndrawnRow>
  // Whether the table has rows the map draws, listed above.
  others: boolean
}) {
  if (rows.length === 0) return null
  return (
    <>
      <p className="mt-2 text-[13px] text-muted-foreground">
        The register report's table {others ? "also has" : "has"} these rows as
        printed. They name no single person, so the map doesn't draw them.
      </p>
      <ul aria-label="Rows not drawn" className="flex flex-col text-[13px]">
        {/* Decision: a page renders a list of stored rows through BoundedRows
            (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
        <BoundedRows rows={rows}>
          {(row, at) => (
            <li key={at} className="py-1.5 wrap-anywhere">
              <div className="font-medium">{row.name}</div>
              <OwnerRows rows={[row]} />
            </li>
          )}
        </BoundedRows>
      </ul>
    </>
  )
}
