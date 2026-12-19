import { IconAlertTriangle } from "@tabler/icons-react"
import type { RelayGap } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { wibClock } from "@/lib/format"

const clock = (at: DateTime.Utc) =>
  Effect.runSync(wibClock(DateTime.toEpochMillis(at)))

// A relay gap's WIB span: 10:05–10:20 WIB, or from 15:40 WIB for one still
// open at the seal.
const span = ({ from, to }: RelayGap) =>
  to === undefined
    ? `from ${clock(from)} WIB`
    : `${clock(from)}–${clock(to)} WIB`

/**
 * Above Market Summary's parts on a partial day: each relay gap's span, and
 * that the figures miss what traded in them. An `<output>`, a status that
 * screen readers announce. Nothing on a day with no relay gap.
 */
export function PartialDayBanner({ gaps }: { gaps: ReadonlyArray<RelayGap> }) {
  if (gaps.length === 0) return null
  return (
    <output className="border-warning flex items-start gap-2 rounded-md border px-3 py-2 text-[13px]">
      <IconAlertTriangle
        aria-hidden
        className="text-warning mt-0.5 size-4 shrink-0"
      />
      <span>
        <b className="font-semibold">Partial day.</b>{" "}
        {`The relay missed ${gaps.map(span).join(", ")}. `}
        {`The figures miss what traded during ${gaps.length === 1 ? "that gap" : "those gaps"}.`}
      </span>
    </output>
  )
}
