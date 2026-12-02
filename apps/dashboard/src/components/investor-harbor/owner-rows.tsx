// Rows of a register report in the side panel, as printed: a percentage that
// is none flagged, and the band's figure under one it differs from.
import { IconAlertTriangle } from "@tabler/icons-react"
import { Effect } from "effect"

import { percentOf } from "@/components/stocks/holder-cells"
import type { BandFigure } from "@/lib/investor-harbor-band-figure"
import { BAND_TITLE } from "@/lib/investor-harbor-graph"
import { type OwnerRow, ownerRowText } from "@/lib/investor-harbor-owners"

// What the map draws by, where the report says otherwise.
// Decision: an ultimate beneficial owner's link carries no stake
// (apps/dashboard/docs/adr/0155-an-ultimate-beneficial-owners-link-carries-no-stake.md)
const bandText = Effect.fnUntraced(function* (
  { band, percentageHundredths }: BandFigure,
  direct: boolean
) {
  const figure = yield* percentOf(percentageHundredths)
  return `The map draws ${direct ? "" : "that holder's "}${figure}, from the ${BAND_TITLE[band]} band`
})

export function OwnerRows({ rows }: { rows: ReadonlyArray<OwnerRow> }) {
  return rows.map((row, at) => {
    // A figure is never parted from its %.
    const text = Effect.runSync(ownerRowText(row)).replaceAll(" %", "\u00a0%")
    return (
      <div key={at} className="num text-[12px] text-muted-foreground">
        {row.percentage === undefined ? (
          <div className="text-warning flex gap-1.5">
            <IconAlertTriangle
              aria-hidden
              className="mt-0.5 size-3.5 shrink-0"
              stroke={1.75}
            />
            <span className="min-w-0">{text}</span>
          </div>
        ) : (
          text
        )}
        {row.band && (
          <div>{Effect.runSync(bandText(row.band, row.direct))}</div>
        )}
      </div>
    )
  })
}
