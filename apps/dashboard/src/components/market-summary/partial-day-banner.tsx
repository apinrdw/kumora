import { IconAlertTriangle } from "@tabler/icons-react"
import type { RelayGap } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { wibClock } from "@/lib/format"

// A relay gap's WIB span: 10:05–10:20 WIB, or 15:40 WIB to the close for
// one still open at the seal.
const span = Effect.fnUntraced(function* ({ from, to }: RelayGap) {
  const start = yield* wibClock(DateTime.toEpochMillis(from))
  return to === undefined
    ? `${start} WIB to the close`
    : `${start}–${yield* wibClock(DateTime.toEpochMillis(to))} WIB`
})

const spans = new Intl.ListFormat("en-US", { type: "conjunction" })

/**
 * Above Market Summary's parts on a partial day, across their whole grid:
 * each relay gap's span, and that the figures miss what traded in them. An
 * `<output>`, a status that screen readers announce. Nothing on a day with
 * no relay gap.
 */
export function PartialDayBanner({ gaps }: { gaps: ReadonlyArray<RelayGap> }) {
  if (gaps.length === 0) return null
  return (
    <output className="border-warning col-span-full flex items-start gap-2 rounded-md border px-3 py-2 text-[13px]">
      <IconAlertTriangle
        aria-hidden
        className="text-warning mt-0.5 size-4 shrink-0"
      />
      <span>
        <b className="font-semibold">Partial day.</b>{" "}
        {`The relay missed ${spans.format(Effect.runSync(Effect.forEach(gaps, span)))}. `}
        {`The figures miss what traded during ${gaps.length === 1 ? "that gap" : "those gaps"}.`}
      </span>
    </output>
  )
}
