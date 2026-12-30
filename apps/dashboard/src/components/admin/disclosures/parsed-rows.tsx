// What the parse runs read from a Disclosure list row's disclosure
// (../../../server/disclosures/parsed-rows.ts): its parse badge beside the
// title and, opened, each read's outcome and the rows stored, read from the
// server when the row opens.
import { clientRuntime } from "@workspace/client"
import type { LoaderError } from "@workspace/server/loader"
import { cn } from "@workspace/ui/lib/utils"
import { DateTime, Effect, Exit, Fiber } from "effect"
import { useEffect, useEffectEvent, useState } from "react"

import { nameOf } from "@/components/admin/disclosures/category-name"
import { KBadge, type KBadgeTone } from "@/components/k/badge"
import { KButton } from "@/components/k/button"
import { orSignInAgain } from "@/components/market-live/sign-in-again"
import { OpenInvestorHarborLink } from "@/components/stocks/holder-cells"
import { plain, price } from "@/lib/format"
import type { DisclosureKey } from "@/server/disclosures/key"
import type {
  Parse,
  ParsedHolder,
  ParsedRows,
  ParseRead,
} from "@/server/disclosures/parsed-rows"

/** Reads the rows stored of one disclosure from the server. */
export type ReadParsedRows = (
  disclosure: DisclosureKey
) => Effect.Effect<ParsedRows, LoaderError>

// In the coverage cards' words: "not adding up", "failed", "waiting".
const BADGE: Record<
  NonNullable<Parse["badge"]>,
  { label: string; tone: KBadgeTone; title: string }
> = {
  parsed: { label: "Parsed", tone: "up", title: "A parse run read its rows" },
  "not-adding-up": {
    label: "Not adding up",
    tone: "warning",
    title: "Read, but a holder's shares or dates don't add up",
  },
  failed: {
    label: "Parse failed",
    tone: "down",
    title: "A parse run read it and stored no rows of this read",
  },
  "no-owner-table": {
    label: "No owner table",
    tone: "neutral",
    title: "A register report of a period before April 2026, which has none",
  },
  waiting: {
    label: "Parse waiting",
    tone: "neutral",
    title: "Its category is parsed and no run has read it yet",
  },
}

/** The parse badge beside a row's title; none for a file a run found isn't
 * a register report. */
export function ParseBadge({ parse }: { parse: Parse | null }) {
  if (parse === null || parse.badge === null) return null
  const { label, tone, title } = BADGE[parse.badge]
  return (
    <KBadge tone={tone} icon={false} title={title}>
      {label}
    </KBadge>
  )
}

const OUTCOME: Record<ParseRead["outcome"], string> = {
  parsed: "Parsed",
  early: "Early: a period before April 2026, which has no owner table",
  other: "Other: filed under another title and not a register report",
  failed: "Failed",
}

function ReadLine({ read }: { read: ParseRead }) {
  return (
    <li className="text-xs leading-5">
      <span className="font-semibold">
        {Effect.runSync(nameOf(read.category))} read:
      </span>{" "}
      <span
        className={cn(
          read.outcome === "parsed" && !read.addsUp && "text-warning",
          read.outcome === "failed" && "text-down"
        )}
      >
        {OUTCOME[read.outcome]}
        {read.outcome === "parsed" && !read.addsUp && ", not adding up"}
      </span>
      {read.message !== null && <span>: {read.message}</span>}
      <span className="text-secondary-text">
        {" "}
        · parser <span className="font-data">{read.parserVersion}</span>
      </span>
    </li>
  )
}

const percent = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 })

type Format = (n: number) => Effect.Effect<string>

const figure = Effect.fnUntraced(function* (
  value: number | null,
  format: Format
) {
  return value === null ? "—" : yield* format(value)
})

const percentOf = Effect.fnUntraced(function* (n: number) {
  return `${percent.format(n)}%`
})

// before → after
function Change({
  before,
  after,
  format,
}: {
  before: number | null
  after: number | null
  format: Format
}) {
  return (
    <span className="num whitespace-nowrap">
      {Effect.runSync(figure(before, format))} →{" "}
      {Effect.runSync(figure(after, format))}
    </span>
  )
}

const KIND = { buy: "Buy", sell: "Sell", other: "Other" } as const

function NotAddingUpReason({ reason }: { reason: string | null }) {
  if (reason === null) return null
  return <span className="text-warning [overflow-wrap:anywhere]">{reason}</span>
}

function Holder({ holder }: { holder: ParsedHolder }) {
  return (
    <li
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-sm border border-border p-2",
        !holder.addsUp && "border-warning"
      )}
    >
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold">
        <span className="[overflow-wrap:anywhere]">{holder.holder}</span>
        {!holder.addsUp && (
          <KBadge tone="warning" icon={false}>
            Not adding up
          </KBadge>
        )}
      </span>
      <NotAddingUpReason reason={holder.notAddingUp} />
      <span className="text-secondary-text flex flex-wrap gap-x-4">
        <span>
          Shares{" "}
          <Change
            before={holder.sharesBefore}
            after={holder.sharesAfter}
            format={plain}
          />
        </span>
        <span>
          Voting rights{" "}
          <Change
            before={holder.percentBefore}
            after={holder.percentAfter}
            format={percentOf}
          />
        </span>
      </span>
      {holder.transactions.length > 0 && (
        <ul
          aria-label={`Transactions of ${holder.holder}`}
          className="flex flex-col gap-0.5"
        >
          {holder.transactions.map((transaction, index) => (
            <li key={index} className="[overflow-wrap:anywhere]">
              {[
                KIND[transaction.kind],
                transaction.ownership,
                transaction.shares === null
                  ? null
                  : `${Effect.runSync(plain(transaction.shares))} shares`,
                transaction.price === null
                  ? null
                  : `at Rp${Effect.runSync(price(transaction.price))}`,
                transaction.date,
                transaction.purpose,
              ]
                .filter((part) => part !== null)
                .join(" · ")}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

const MONTH = DateTime.formatIntl(
  new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
)

// October 2026, or the period as stored when it isn't a month.
const monthName = Effect.fnUntraced(function* (period: string) {
  return /^\d{4}-\d\d$/.test(period)
    ? MONTH(DateTime.makeUnsafe(`${period}-01T00:00:00Z`))
    : period
})

function Rows({
  disclosure,
  rows: { ownershipChange, registerReport },
}: {
  disclosure: DisclosureKey
  rows: ParsedRows
}) {
  if (ownershipChange === null && registerReport === null)
    return <p className="text-secondary-text text-xs">No rows are stored.</p>
  return (
    <>
      {ownershipChange !== null && (
        <ul
          aria-label={`Holders read from ${disclosure}`}
          className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] gap-2 text-xs leading-5"
        >
          {ownershipChange.holders.map((holder, index) => (
            <Holder key={index} holder={holder} />
          ))}
        </ul>
      )}
      {registerReport !== null && (
        <section
          aria-label={`Register report read from ${disclosure}`}
          className="flex flex-col gap-1 text-xs leading-5"
        >
          <p className="flex flex-wrap items-center gap-x-3">
            <span>
              Period{" "}
              <span className="font-semibold">
                {Effect.runSync(monthName(registerReport.period))}
              </span>
            </span>
            <OpenInvestorHarborLink
              search={{ stock: registerReport.stockCode }}
            />
          </p>
          {registerReport.owners.length === 0 ? (
            <p className="text-secondary-text">
              Its ultimate beneficial owners' table is empty.
            </p>
          ) : (
            <ol
              aria-label="Ultimate beneficial owners"
              className="columns-[28rem] gap-6"
            >
              {registerReport.owners.map((owner, index) => (
                <li
                  key={index}
                  className="flex break-inside-avoid flex-wrap gap-x-2"
                >
                  <span className="font-data text-secondary-text">
                    {index + 1}.
                  </span>
                  <span className="[overflow-wrap:anywhere]">{owner.name}</span>
                  <span className="text-secondary-text [overflow-wrap:anywhere]">
                    {owner.direct ? "direct" : `through ${owner.route ?? "—"}`}
                  </span>
                  <span className="num">{owner.percentage}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </>
  )
}

interface Read {
  readonly attempt: number
  readonly rows: ParsedRows | undefined
  readonly failed: boolean
}

// `disclosure`'s rows, read once it mounts and again by `again`.
function useParsedRows(disclosure: DisclosureKey, read: ReadParsedRows) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<Read>({
    attempt: -1,
    rows: undefined,
    failed: false,
  })
  const answered = useEffectEvent(
    (tried: number, exit: Exit.Exit<ParsedRows, LoaderError>) =>
      setState(
        Exit.isSuccess(exit)
          ? { attempt: tried, rows: exit.value, failed: false }
          : { ...state, attempt: tried, failed: true }
      )
  )
  useEffect(() => {
    const fiber = clientRuntime.runFork(
      Effect.exit(orSignInAgain(read(disclosure))).pipe(
        Effect.map((exit) => answered(attempt, exit))
      )
    )
    return () => {
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [disclosure, read, attempt])
  return {
    ...state,
    pending: state.attempt !== attempt,
    again: () => setAttempt((last) => last + 1),
  }
}

function StoredRows({
  disclosure,
  read,
}: {
  disclosure: DisclosureKey
  read: ReadParsedRows
}) {
  const { rows, failed, pending, again } = useParsedRows(disclosure, read)
  if (rows !== undefined) return <Rows disclosure={disclosure} rows={rows} />
  if (failed && !pending)
    return (
      <p className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-down">The rows couldn't be read.</span>
        <KButton variant="secondary" size="sm" onClick={again}>
          Try again
        </KButton>
      </p>
    )
  return (
    <p role="status" className="text-secondary-text text-xs">
      Reading the rows…
    </p>
  )
}

/** What the parse runs read of an opened row: each read, and the rows stored. */
export function ParsedDetail({
  disclosure,
  parse,
  read,
}: {
  disclosure: DisclosureKey
  parse: Parse | null
  read: ReadParsedRows
}) {
  if (parse === null) return null
  return (
    <div className="mt-2 flex flex-col gap-2 border-t border-border pt-2">
      {parse.reads.length === 0 ? (
        <p className="text-secondary-text text-xs">
          Its category is parsed, and no run has read it yet.
        </p>
      ) : (
        <>
          <ul aria-label={`Parse reads of ${disclosure}`}>
            {parse.reads.map((each) => (
              <ReadLine key={each.category} read={each} />
            ))}
          </ul>
          <StoredRows disclosure={disclosure} read={read} />
        </>
      )}
    </div>
  )
}
