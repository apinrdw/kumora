import type { WibDate } from "@workspace/relay"
import { clientRuntime } from "@workspace/client"
import type { LoaderError } from "@workspace/server/loader"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, Exit, Fiber } from "effect"
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react"

import { useRefresh } from "@/components/admin/archive/use-live-page"
import { BoundedRows } from "@/components/k/bounded-rows"
import { KButton } from "@/components/k/button"
import { KSkeleton } from "@/components/k/skeleton"
import { kFocus } from "@/components/k/styles"
import { orSignInAgain } from "@/components/market-live/sign-in-again"
import { disclosureDayName } from "@/lib/disclosure-days"
import { count, datedTime, plain } from "@/lib/format"
import type { DisclosureDayDetail } from "@/server/disclosures/day-detail"
import type { DisclosureKey } from "@/server/disclosures/key"

import { DAY_STATE, DayMark } from "./day-marks"

/** Reads one disclosure day from the server. */
export type ReadDisclosureDay = (
  day: WibDate
) => Effect.Effect<DisclosureDayDetail, LoaderError>

interface DayRead {
  // The read under way or last ended, as useDay names its reads.
  readonly name: string
  readonly ended: boolean
  // Whether the last read that ended failed.
  readonly failed: boolean
  // What the last read that succeeded answered.
  readonly detail: DisclosureDayDetail | undefined
}

// `day`, read when it opens, each time the page's own data is read again
// (`readAt`), by `again`, and after a read that failed every 5 seconds. The
// last figures stay until new ones come, and one read ends before the next:
// those asked for meanwhile are one. `onFirst` is called before the first
// figures show.
function useDay(
  day: WibDate,
  readAt: string,
  readDay: ReadDisclosureDay,
  onFirst: () => void
) {
  const [attempt, setAttempt] = useState(0)
  const name = `${readAt} ${attempt}`
  const [read, setRead] = useState<DayRead>({
    name,
    ended: false,
    failed: false,
    detail: undefined,
  })
  if (read.ended && read.name !== name) setRead({ ...read, name, ended: false })
  const answered = useEffectEvent(
    (exit: Exit.Exit<DisclosureDayDetail, LoaderError>) => {
      const ended = { name: read.name, ended: true }
      if (Exit.isFailure(exit)) {
        setRead({ ...read, ...ended, failed: true })
        return
      }
      if (read.detail === undefined) onFirst()
      setRead({ ...ended, failed: false, detail: exit.value })
    }
  )
  const reading = read.name
  useEffect(() => {
    const fiber = clientRuntime.runFork(
      Effect.exit(orSignInAgain(readDay(day))).pipe(
        Effect.map((exit) => answered(exit)),
        Effect.annotateLogs({ reading })
      )
    )
    return () => {
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [day, reading, readDay])
  const again = () => setAttempt((last) => last + 1)
  useRefresh(read.failed, () => Effect.sync(again))
  return {
    detail: read.detail,
    failed: read.failed,
    pending: !read.ended,
    again,
  }
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-secondary-text">{label}</dt>
      <dd className="num">{children}</dd>
    </div>
  )
}

function Instant({ at }: { at: string | null }) {
  return at === null ? "—" : Effect.runSync(datedTime(at))
}

// The attachments of one list: their paths, each with its disclosure and
// what happened to it.
function Paths<
  Row extends { readonly disclosure: DisclosureKey; readonly path: string },
>({
  label,
  total,
  rows,
  children,
}: {
  label: string
  total: number
  rows: ReadonlyArray<Row>
  children: (row: Row) => ReactNode
}) {
  if (rows.length === 0) return null
  return (
    <div className="flex flex-col gap-1.5">
      <ul aria-label={label} className="flex flex-col gap-2">
        {/* Decision: a page renders a list of stored rows through BoundedRows
            (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
        <BoundedRows rows={rows}>
          {(row) => (
            <li
              key={`${row.disclosure} ${row.path}`}
              className="flex flex-col text-xs leading-[18px]"
            >
              <span className="font-data break-all">{row.path}</span>
              <span className="font-data break-all text-muted-foreground">
                {row.disclosure}
              </span>
              {children(row)}
            </li>
          )}
        </BoundedRows>
      </ul>
      {rows.length < total && (
        <p className="text-xs leading-[18px] text-muted-foreground">
          The first {rows.length} of{" "}
          {Effect.runSync(count(total, "attachment", "attachments"))}.
        </p>
      )}
    </div>
  )
}

// What failed of a waiting attachment: its download, storing it, or both.
function WaitingReasons({
  firstFailedAt,
  lastError,
  storageFirstFailedAt,
  storageError,
}: DisclosureDayDetail["waitingAttachments"][number]) {
  if (firstFailedAt === null && storageFirstFailedAt === null)
    return <span className="text-secondary-text">Waits to be downloaded</span>
  return (
    <>
      {firstFailedAt !== null && (
        <span className="text-warning break-words">
          {lastError}, failing since <Instant at={firstFailedAt} />
        </span>
      )}
      {storageFirstFailedAt !== null && (
        <span className="text-warning break-words">
          Not stored: {storageError}, failing since{" "}
          <Instant at={storageFirstFailedAt} />
        </span>
      )}
    </>
  )
}

function Detail({ detail }: { detail: DisclosureDayDetail }) {
  const { state } = detail
  return (
    <>
      <p className="flex items-center gap-2 text-[13px] leading-5">
        <DayMark state={state} className="size-3" />
        {DAY_STATE[state].label}
      </p>
      {state === "not-listed" && (
        <p className="text-secondary-text text-[13px] leading-5">
          No run has listed this day yet.
        </p>
      )}
      {detail.unlisted !== null && (
        <p className="text-down text-[13px] leading-5 [overflow-wrap:anywhere]">
          No run could list it{" "}
          {detail.unlisted.since === null ? (
            `for at least ${Effect.runSync(count(detail.unlisted.days, "day", "days"))}`
          ) : (
            <>
              since <Instant at={detail.unlisted.since} />
            </>
          )}
          : {detail.unlisted.message}
        </p>
      )}
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px] leading-5">
        <Figure label="Disclosures">
          {Effect.runSync(plain(detail.disclosures))}
        </Figure>
        <Figure label="Attachments stored">
          {Effect.runSync(plain(detail.stored))}
        </Figure>
        <Figure label="Waiting">
          {Effect.runSync(plain(detail.waiting))}
          {detail.stuckAttachments > 0 && (
            <span className="text-down">
              , {Effect.runSync(plain(detail.stuckAttachments))} stuck
            </span>
          )}
        </Figure>
        <Figure label="Unavailable">
          {Effect.runSync(plain(detail.unavailable))}
        </Figure>
        <Figure label="Last listed">
          <Instant at={detail.listedAt} />
        </Figure>
        <Figure label="Completed">
          <Instant at={detail.completeAt} />
        </Figure>
      </dl>
      <Paths
        label="Waiting attachments"
        total={detail.waiting}
        rows={detail.waitingAttachments}
      >
        {(row) => <WaitingReasons {...row} />}
      </Paths>
      <Paths
        label="Unavailable attachments"
        total={detail.unavailable}
        rows={detail.unavailableAttachments}
      >
        {({ unavailableAt, lastError }) => (
          <span className="text-secondary-text break-words">
            Unavailable since <Instant at={unavailableAt} />: {lastError}
          </span>
        )}
      </Paths>
    </>
  )
}

/**
 * One disclosure day in full, read with `readDay`: its state, what it holds,
 * waits for and lacks. `readAt`, when the page's own data was read, reads it
 * again as it changes. Give it the day as its key, and the `heading` level
 * that follows where it opens.
 */
export function DisclosureDayDetailPanel({
  day,
  heading: Heading = "h5",
  readAt,
  readDay,
}: {
  day: WibDate
  heading?: "h4" | "h5"
  readAt: string
  readDay: ReadDisclosureDay
}) {
  const id = useId()
  const section = useRef<HTMLElement>(null)
  const { detail, failed, pending, again } = useDay(
    day,
    readAt,
    readDay,
    () => {
      // From Read again, which goes.
      if (section.current?.contains(document.activeElement))
        section.current.focus({ preventScroll: true })
    }
  )
  return (
    <section
      ref={section}
      // Takes focus from Read again, which goes once the day is read.
      tabIndex={-1}
      aria-labelledby={id}
      className={cn("flex min-w-0 flex-col gap-3", kFocus)}
    >
      <Heading id={id} className="text-[15px] leading-[22px] font-semibold">
        {Effect.runSync(disclosureDayName(day))}
      </Heading>
      {/* One read before keeps what it read. */}
      {failed && detail === undefined && (
        <div
          role="alert"
          className="text-down flex flex-wrap items-center gap-3 text-[13px] leading-5"
        >
          Couldn't read this day.
          <KButton
            variant="secondary"
            size="sm"
            loading={pending}
            focusableWhenDisabled
            onClick={again}
          >
            Read again
          </KButton>
        </div>
      )}
      {detail === undefined ? (
        !failed && <KSkeleton kind="text" />
      ) : (
        <Detail detail={detail} />
      )}
    </section>
  )
}
