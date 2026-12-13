import { IconAlertTriangle } from "@tabler/icons-react"
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible"
import type { WibDate } from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"
import { useEffect, useState, type ReactNode } from "react"

import { RECENT_DAYS, recentClosedDays } from "../worker/broker-codes/hours.ts"
import { brokerCodesTargets } from "../worker/broker-codes/poster.ts"
import type { BrokerCodesProgress } from "../worker/broker-codes/run-queue.ts"
import {
  incompleteDaysStore,
  isSettingsChange,
  loadSettings,
  type Settings,
} from "../worker/settings.ts"
import { dayStatus, dayView } from "./broker-codes-view.ts"
import { optionsRuntime } from "./runtime.ts"
import { useStored } from "./use-stored.ts"

type DayRow = { day: WibDate } & Effect.Success<ReturnType<typeof dayView>>

// The last 10 trading days, from Production's status, each with whether
// it is a checked day and whether the extra target's copy is behind.
const loadDays = Effect.fnUntraced(function* (settings: Settings) {
  const days = yield* recentClosedDays(yield* DateTime.now, RECENT_DAYS)
  const checked = yield* incompleteDaysStore.checked
  const { production, extra } = yield* brokerCodesTargets(settings)
  const statusFrom = (target: typeof extra, day: WibDate) =>
    Option.isSome(target)
      ? dayStatus(target.value, day)
      : Effect.succeed(Option.none())
  return yield* Effect.forEach(
    days,
    (day) =>
      Effect.gen(function* () {
        const view = yield* dayView(
          yield* statusFrom(production, day),
          yield* statusFrom(extra, day),
          checked.includes(day)
        )
        return { day, ...view } satisfies DayRow
      }),
    { concurrency: "unbounded" }
  )
})

const loadStoredSettings = Effect.map(loadSettings, Option.some)

// The days are asked again when the queue moves to another walk, day or
// state, and when the targets change.
const progressKey = (progress: Option.Option<BrokerCodesProgress>) =>
  Effect.sync(() =>
    Option.match(progress, {
      onNone: () => "",
      onSome: (each) =>
        each.state === "walking"
          ? `${each.walk} ${each.day} ${each.feed} ${each.route ?? ""}`
          : each.state,
    })
  )

// A cell that stands out by an icon as well as its color.
function Problem({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-start gap-1.5 text-amber-400">
      <IconAlertTriangle
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0"
      />
      {children}
    </span>
  )
}

const columns = [
  "Day",
  "Codes",
  "Site",
  "Cross-check",
  "Order numbers",
  "Extra target",
]

const cell = "px-2 py-1.5 align-top first:pl-0 last:pr-0"

function DayCells({ row, held }: { row: DayRow; held: ReactNode }) {
  return (
    <tr data-day={row.day} className="border-t">
      <td className={`${cell} whitespace-nowrap`}>{row.day}</td>
      <td className={`${cell} whitespace-nowrap`}>
        {row.incomplete ? <Problem>{held}</Problem> : held}
      </td>
      <td className={cell}>{row.sites}</td>
      <td className={`${cell} whitespace-nowrap`}>
        {row.crossCheckDiffers ? (
          <Problem>{row.crossCheck}</Problem>
        ) : (
          row.crossCheck
        )}
      </td>
      <td className={cell}>
        {row.orderNumbersDiffer ? (
          <Problem>{row.orderNumbers}</Problem>
        ) : (
          row.orderNumbers
        )}
      </td>
      <td className={cell}>{row.behind && <Problem>Behind</Problem>}</td>
    </tr>
  )
}

// A day's rows. One with missing trades opens them in a row under its own.
function Day({ row }: { row: DayRow }) {
  if (row.missing.length === 0)
    return (
      <tbody>
        <DayCells row={row} held={row.held} />
      </tbody>
    )
  return (
    <Collapsible render={<tbody />}>
      <DayCells
        row={row}
        held={
          <CollapsibleTrigger
            aria-label={`${row.held} on ${row.day}`}
            className="h-auto min-h-0 w-auto p-0 leading-5 font-normal text-inherit"
          >
            {row.held}
          </CollapsibleTrigger>
        }
      />
      <CollapsiblePanel render={<tr />}>
        <td colSpan={columns.length} className="pb-3">
          <p
            aria-label={`Missing trades on ${row.day}`}
            className="max-h-40 overflow-auto text-muted-foreground"
          >
            {row.missing.join(", ")}
            {row.more > 0 && ` and ${row.more.toLocaleString("en")} more`}
          </p>
        </td>
      </CollapsiblePanel>
    </Collapsible>
  )
}

export function RecentDays({
  progress,
}: {
  progress: Option.Option<BrokerCodesProgress>
}) {
  // The rows, and the progress they were asked for. The old rows stay
  // while the table is busy asking for the current progress's.
  const [{ asked, rows: days }, setDays] = useState<{
    readonly asked: string | undefined
    readonly rows: ReadonlyArray<DayRow>
  }>({ asked: undefined, rows: [] })
  const key = Effect.runSync(progressKey(progress))
  const settings = useStored(
    loadStoredSettings,
    isSettingsChange,
    Option.none<Settings>()
  )
  useEffect(() => {
    if (Option.isNone(settings)) return
    // Only the latest ask's rows show: an earlier one may answer later.
    let latest = true
    void optionsRuntime.runPromise(loadDays(settings.value)).then((rows) => {
      if (latest) setDays({ asked: key, rows })
    })
    return () => {
      latest = false
    }
  }, [key, settings])
  return (
    <div className="overflow-x-auto">
      <table
        aria-label="Last 10 trading days"
        aria-busy={asked !== key}
        className="w-full min-w-2xl tabular-nums"
      >
        <thead>
          <tr className="text-left text-muted-foreground *:px-2 *:pb-1.5 *:font-medium *:whitespace-nowrap *:first:pl-0">
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        {days.map((row) => (
          <Day key={row.day} row={row} />
        ))}
      </table>
    </div>
  )
}
