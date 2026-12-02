// How a month's state is marked on the wall, named in its panel and in the
// legend.
import {
  IconAlertTriangle,
  IconCheck,
  IconClock,
  IconDownload,
  IconFileOff,
  IconMinus,
  IconRefresh,
  IconX,
} from "@tabler/icons-react"
import { Effect } from "effect"

import type { MarkStyle } from "@/components/admin/archive/month-grid"
import type { CoverageMonth, KseiMonth } from "@/server/ksei/coverage"
import { FIRST_MONTH } from "@/server/ksei/first-month"
import { KIND_LABEL, KseiReportKind } from "@/server/ksei/kind"

const COMPLETE = {
  className: "border-up/70 bg-up/25 text-up",
  Icon: IconCheck,
}

// Each state differs in shape as well as color: a check, a refresh arrow and
// a warning sign in filled squares, an arrow into a tray in a filled square,
// a crossed-out file, a clock, a dash and a cross in outlined ones, and an
// empty dashed square. A
// report no parse run reads is done once held, so it has the parsed ones'
// mark. Not found and never looked for ask nothing of an admin: they are
// neutral.
export const MONTH_STATE = {
  parsed: { label: "Parsed", ...COMPLETE },
  held: { label: "Held", ...COMPLETE },
  stale: {
    label: "Stale",
    className: "border-warning/70 bg-warning/20 text-warning",
    Icon: IconRefresh,
  },
  "parse-failed": {
    label: "Parse failed",
    className: "border-down/80 bg-down/15 text-down",
    Icon: IconAlertTriangle,
  },
  "not-parsed": {
    label: "Held, not parsed yet",
    className: "border-info/70 bg-info/20 text-info",
    Icon: IconDownload,
  },
  empty: {
    label: "Empty",
    className: "border-warning/70 text-warning",
    Icon: IconFileOff,
  },
  "not-archived-yet": {
    label: "Not archived yet",
    className: "border-info/70 text-info",
    Icon: IconClock,
  },
  late: {
    label: "Late",
    className: "border-down/80 text-down",
    Icon: IconMinus,
  },
  "not-found": {
    label: "Not found",
    className: "border-strong text-muted-foreground",
    Icon: IconX,
  },
  "never-looked-for": {
    label: "Never looked for",
    className: "border-dashed border-muted-foreground",
    Icon: null,
  },
} as const satisfies Record<KseiMonth["state"], MarkStyle>

const { parsed, held, ...OTHERS } = MONTH_STATE

/** The legend's marks, with the one two states share named for both. */
export const LEGEND: ReadonlyArray<MarkStyle> = [
  { ...parsed, label: `${parsed.label}, or ${held.label.toLowerCase()}` },
  ...Object.values(OTHERS),
]

const MONTH_NAME = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
})

/** A `YYYY-MM` month: November 2018 */
export const monthName = (month: string) =>
  Effect.sync(() => MONTH_NAME.format(new Date(`${month}-01T00:00:00Z`)))

/** The KSEI archive's first month. */
export const FIRST_MONTH_NAME = Effect.runSync(monthName(FIRST_MONTH))

/** A month's button: its name and both kinds' states. */
export const monthLabel = Effect.fnUntraced(function* ({
  month,
  kinds,
}: CoverageMonth) {
  const states = KseiReportKind.literals.map(
    (kind) => `${KIND_LABEL[kind]}: ${MONTH_STATE[kinds[kind].state].label}.`
  )
  return `${yield* monthName(month)}. ${states.join(" ")}`
})
