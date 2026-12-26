// Insider net buying (GLOSSARY.md) as the Net buying table above the Insider
// tab's list (spec apinrdw/kumora#1165): each group's figures, or those of the
// one holder the tab is filtered to, over the last 3 months and the last year,
// then what was left out. A table where the card is
// 36rem wide, below it a block for each group, so nothing scrolls sideways.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { type KColumn, KDataTable } from "@/components/k/data-table"
import { kCard } from "@/components/k/styles"
import { PanelHead } from "@/components/stocks/panel-head"
import type {
  Figures,
  LeftOutReason,
  NetBuying,
  NetBuyingRow,
} from "@/domain/net-buying"
import { figure } from "@/lib/disclosure-run-text"
import { compactIdr, directionTone, lots, pct, sign } from "@/lib/format"

const NOTES = (
  <>
    <p className="m-0">
      Lots bought less lots sold, from the ownership changes holders reported to
      IDX. Directors and commissioners are people a report marks so; a company
      marked so, and a holder whose role isn't stated, count under other
      holders.
    </p>
    <p className="m-0">
      Only trades count, each once: not repo, share lending, a restructuring
      within a group, pay in shares or a corporate action, told by the purpose
      as filed, nor a report whose shares don't add up or that a later one
      states again.
    </p>
    <p className="m-0">
      A trade counts on its own day, or on its report's published day when it
      has no usable date. Lots from before a split are adjusted to today's,
      unlike the list's.
    </p>
    <p className="m-0">
      The value is the lots at the price filed, never at a close. A price over
      10 times the stock's close around that day, or under a tenth of it, is
      read as the trade's total when that fits, and gives no value when it
      doesn't or there is no close within 30 days. The % is of the newest
      monthly listed shares.
    </p>
  </>
)

const GROUP: Record<Exclude<NetBuyingRow["group"], "holder">, string> = {
  directors: "Directors and commissioners",
  others: "Other holders",
}

const PERIODS = [
  { key: "threeMonths", label: "Last 3 months" },
  { key: "year", label: "Last year" },
] as const
type Period = (typeof PERIODS)[number]["key"]

const LEFT_OUT: Record<LeftOutReason, string> = {
  "not-adding-up": "not adding up",
  replaced: "replaced by a later report",
  repo: "with a repo",
  "share-lending": "with share lending",
  restructuring: "with a restructuring",
  "pay-in-shares": "with pay in shares",
  "corporate-action": "with a corporate action",
  "other-transaction": "with an other transaction",
  unstated: "with no shares stated",
}

// "Not counted in the last year: 4 reports not adding up, 3 replaced by a
// later report. 12 ownership changes not read yet."; "" with neither.
const leftOutText = Effect.fnUntraced(function* ({
  leftOut,
  unread,
}: NetBuying) {
  const parts = yield* Effect.forEach(leftOut, ({ reason, reports }, index) =>
    Effect.map(
      index === 0 ? figure(reports, "report", "reports") : lots(reports),
      (reported) => `${reported} ${LEFT_OUT[reason]}`
    )
  )
  return [
    ...(parts.length === 0
      ? []
      : [`Not counted in the last year: ${parts.join(", ")}.`]),
    ...(unread === 0
      ? []
      : [
          `${yield* figure(unread, "ownership change", "ownership changes")} not read yet.`,
        ]),
  ].join(" ")
})

const holdersText = Effect.fnUntraced(function* ({ buyers, sellers }: Figures) {
  return [
    ...(buyers === 0 ? [] : [yield* figure(buyers, "buyer", "buyers")]),
    ...(sellers === 0 ? [] : [yield* figure(sellers, "seller", "sellers")]),
  ].join(" · ")
})

// "+0.20% of listed · +Rp10 M", without what the read has none of.
const sizeText = Effect.fnUntraced(function* ({ percent, value }: Figures) {
  return [
    ...(percent === null ? [] : [`${yield* pct(percent)} of listed`]),
    ...(value === null ? [] : [yield* compactIdr(value)]),
  ].join(" · ")
})

// Decision: a change shows ▲/▼ and no sign; a balance keeps its +/− sign
// (apps/dashboard/docs/adr/0168-only-a-change-gets-a-triangle-a-balance-keeps-its-sign.md)
function Cell({ row, period }: { row: NetBuyingRow; period: Period }) {
  const figures = row[period]
  const { net, bought, sold, unvalued } = figures
  const size = Effect.runSync(sizeText(figures))
  // One holder's own figures have no holders to number.
  const holders =
    row.group === "holder" ? "" : Effect.runSync(holdersText(figures))
  return (
    <span className="flex flex-col text-[12px] leading-[18px] text-muted-foreground">
      <span
        className={cn(
          "num text-[17px] leading-6 font-semibold",
          Effect.runSync(directionTone(net))
        )}
      >
        {Effect.runSync(sign(net))}
        {Effect.runSync(lots(Math.abs(net)))} lots
      </span>
      {size !== "" && <span className="num">{size}</span>}
      {unvalued > 0 && (
        <span>
          {Effect.runSync(
            figure(unvalued, "trade has no value", "trades have no value")
          )}
        </span>
      )}
      <span className="num">
        {Effect.runSync(lots(bought))} bought · {Effect.runSync(lots(sold))}{" "}
        sold
      </span>
      {holders !== "" && <span>{holders}</span>}
    </span>
  )
}

const CELL = "[&:is(td)]:py-2 [&:is(td)]:align-top"

// A row under its name.
type NamedRow = NetBuyingRow & { readonly name: string }

const COLUMNS: ReadonlyArray<KColumn<NamedRow>> = [
  {
    key: "group",
    label: "Holders",
    className: cn(CELL, "w-[14rem]"),
    cell: ({ name }) => <span className="font-medium">{name}</span>,
  },
  ...PERIODS.map(({ key, label }): KColumn<NamedRow> => ({
    key,
    label,
    align: "right",
    className: CELL,
    cell: (row) => <Cell row={row} period={key} />,
  })),
]

export function NetBuyingTable({
  netBuying,
  holder = "",
}: {
  netBuying: NetBuying
  // The filtered holder's name.
  holder: string | undefined
}) {
  const rows = netBuying.rows.map((row): NamedRow => ({
    ...row,
    name: row.group === "holder" ? holder : GROUP[row.group],
  }))
  const counted = rows.some(({ year }) => year.bought > 0 || year.sold > 0)
  const leftOut = Effect.runSync(leftOutText(netBuying))
  return (
    <section
      aria-labelledby="net-buying"
      className={cn(kCard, "@container flex flex-col gap-3")}
    >
      <PanelHead id="net-buying" title="Net buying" notes={NOTES} />
      {counted ? (
        <>
          {/* Capped, so on a wide screen a figure stays near its group. */}
          <KDataTable
            label="Net buying"
            columns={COLUMNS}
            rows={rows}
            getRowId={({ group }) => group}
            className="hidden max-w-[60rem] @min-[36rem]:block"
          />
          <ul
            aria-label="Net buying"
            className="flex flex-col gap-4 @min-[36rem]:hidden"
          >
            {rows.map((row) => (
              <li key={row.group} className="flex flex-col gap-2">
                <h3 className="text-[13px] font-medium">{row.name}</h3>
                <dl className="m-0 flex flex-col gap-2">
                  {PERIODS.map(({ key, label }) => (
                    <div key={key} className="flex flex-col">
                      <dt className="text-[12px] text-muted-foreground">
                        {label}
                      </dt>
                      <dd className="m-0">
                        <Cell row={row} period={key} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="m-0 text-[13px]">No insider trades in the last year</p>
      )}
      {leftOut !== "" && (
        <p className="m-0 text-[12px] text-muted-foreground">{leftOut}</p>
      )}
    </section>
  )
}
