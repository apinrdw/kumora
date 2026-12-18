// PROTOTYPE, throwaway: three layouts of Investor Harbor's start page under
// its search, on the real /investor-harbor route, switched by ?variant=
// (A, B, C; "now" is today's layout). Each adds four read-only summaries
// of the Day's holder moves: the move tally, value up and down, Foreign vs
// Local, and the top stocks by value. Question: what fills a 5K screen's
// empty space? Fold the winner into start-page.tsx and drop this file.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { type KColumn } from "@/components/k/data-table"
import { Delta } from "@/components/k/delta"
import { kCard } from "@/components/k/styles"
import { PrototypeSwitcher, useVariant } from "@/components/prototype-switcher"
import { lotsChangeSize, percentOf } from "@/components/stocks/holder-cells"
import { MOVEMENT } from "@/components/stocks/holder-movement"
import { plain, rupiah } from "@/lib/format"
import type { InvestorHarborView } from "@/lib/investor-harbor"
import { ORIGIN_LABEL } from "@/lib/investor-harbor-graph"

import { KIND_SHAPE, ORIGIN_COLOR } from "./map-scene"
import { RefocusLink } from "./refocus-link"
import { Swatch } from "./swatch"

type Move = InvestorHarborView["dayHolderMoves"][number]
type Origin = NonNullable<Move["origin"]> | "unknown"

const MOVES = ["new", "up", "down", "transfer", "off list"] as const
const ORIGINS: ReadonlyArray<Origin> = ["foreign", "local", "mixed", "unknown"]

type Sums = { up: number; down: number; net: number }
const sumsOf = (moves: ReadonlyArray<Move>): Sums =>
  moves.reduce(
    (sums, { valueChange: value }) =>
      value === undefined
        ? sums
        : {
            up: sums.up + Math.max(value, 0),
            down: sums.down + Math.max(-value, 0),
            net: sums.net + value,
          },
    { up: 0, down: 0, net: 0 }
  )

const summaryOf = (moves: ReadonlyArray<Move>) => {
  const tally = MOVES.map((move) => ({
    move,
    count: moves.filter((each) => each.move === move).length,
  }))
  const origins = ORIGINS.map((origin) => ({
    origin,
    count: moves.filter((each) => (each.origin ?? "unknown") === origin).length,
    ...sumsOf(moves.filter((each) => (each.origin ?? "unknown") === origin)),
  })).filter(({ count }) => count > 0)
  const byStock = new Map<string, Move[]>()
  for (const move of moves)
    byStock.set(move.code, [...(byStock.get(move.code) ?? []), move])
  const stocks = [...byStock.values()]
    .map((group) => ({
      code: group[0]!.code,
      issuerName: group[0]!.issuerName,
      moves: group.length,
      ...sumsOf(group),
    }))
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
  return { total: moves.length, tally, value: sumsOf(moves), origins, stocks }
}
type Summary = ReturnType<typeof summaryOf>

const rp = (n: number) => Effect.runSync(rupiah(n))
const num = (n: number) => Effect.runSync(plain(n))

function Card({
  title,
  aside,
  className,
  children,
}: {
  title: string
  aside?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section className={cn(kCard, "flex min-w-0 flex-col gap-3", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {aside && <p className="text-[12px] text-muted-foreground">{aside}</p>}
      </div>
      {children}
    </section>
  )
}

function Bar({
  share,
  className,
  end = false,
}: {
  share: number
  className: string
  end?: boolean
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "bg-elevated flex h-1.5 overflow-hidden rounded-full",
        end && "justify-end"
      )}
    >
      <span
        className={cn("block h-full rounded-full", className)}
        style={{ width: `${Math.max(share * 100, share > 0 ? 2 : 0)}%` }}
      />
    </span>
  )
}

function MoveTally({ summary }: { summary: Summary }) {
  const most = Math.max(1, ...summary.tally.map(({ count }) => count))
  return (
    <Card title="Move tally" aside={`${num(summary.total)} holder moves`}>
      <ul className="flex flex-col gap-2">
        {summary.tally.map(({ move, count }) => (
          <li
            key={move}
            className="grid grid-cols-[5rem_minmax(0,1fr)_3rem] items-center gap-3 text-[13px]"
          >
            <span
              className={cn(
                "w-fit rounded-xs px-1.5 py-0.5 text-[11px] font-semibold",
                MOVEMENT[move].text,
                MOVEMENT[move].chip
              )}
            >
              {MOVEMENT[move].label}
            </span>
            <Bar
              share={count / most}
              className={MOVEMENT[move].chip.replace("/15", "")}
            />
            <span className="num text-right">{num(count)}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function ValueInOut({ summary }: { summary: Summary }) {
  const { up, down, net } = summary.value
  const most = Math.max(up, down, 1)
  return (
    <Card title="Value up and down" aside="At each stock's close">
      <div className="grid grid-cols-2 gap-4">
        {(
          [
            ["Value up", up, "text-up", "bg-up"],
            ["Value down", down, "text-down", "bg-down"],
          ] as const
        ).map(([label, value, text, bar]) => (
          <div key={label} className="flex min-w-0 flex-col gap-1.5">
            <span className="text-[12px] text-muted-foreground">{label}</span>
            <span className={cn("num text-[22px] leading-7 font-[650]", text)}>
              {rp(value)}
            </span>
            <Bar share={value / most} className={bar} />
          </div>
        ))}
      </div>
      <div className="flex items-baseline justify-between border-t border-border pt-2 text-[13px]">
        <span className="text-muted-foreground">Net</span>
        <span className="text-[15px] font-semibold">
          <Delta value={net} size={rupiah} />
        </span>
      </div>
    </Card>
  )
}

function OriginDot({ origin }: { origin: Origin }) {
  return (
    <Swatch
      dot={{
        shape: KIND_SHAPE.holder,
        look: "filled",
        color: ORIGIN_COLOR[origin],
        mark: undefined,
      }}
      className="size-3"
    />
  )
}

const originLabel = (origin: Origin) =>
  origin === "unknown" ? "Origin unknown" : ORIGIN_LABEL[origin]

function ForeignLocal({ summary }: { summary: Summary }) {
  const most = Math.max(
    1,
    ...summary.origins.flatMap(({ up, down }) => [up, down])
  )
  return (
    <Card title="Foreign vs Local">
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 text-[13px]">
        <span />
        <span className="text-right text-[11px] text-muted-foreground">
          Value down
        </span>
        <span className="text-[11px] text-muted-foreground">Value up</span>
        <span className="text-right text-[11px] text-muted-foreground">
          Net
        </span>
        {summary.origins.map(({ origin, count, up, down, net }) => (
          <div key={origin} className="contents">
            <span className="flex min-w-0 items-center gap-2">
              <OriginDot origin={origin} />
              <span className="truncate font-semibold">
                {originLabel(origin)}
              </span>
              <span className="num text-[11px] text-muted-foreground">
                {count}
              </span>
            </span>
            <span className="flex flex-col gap-1">
              <span className="num text-down text-right text-[11px]">
                {rp(down)}
              </span>
              <Bar share={down / most} className="bg-down" end />
            </span>
            <span className="flex flex-col gap-1">
              <span className="num text-up text-[11px]">{rp(up)}</span>
              <Bar share={up / most} className="bg-up" />
            </span>
            <span className="text-right">
              <Delta value={net} size={rupiah} />
            </span>
          </div>
        ))}
      </div>
    </Card>
  )
}

function TopStocks({
  summary,
  limit = 12,
  className,
  listClassName,
}: {
  summary: Summary
  limit?: number
  className?: string
  listClassName?: string
}) {
  const shown = summary.stocks.slice(0, limit)
  const most = Math.max(1, ...shown.map(({ net }) => Math.abs(net)))
  return (
    <Card
      title="Top stocks by value"
      aside="Net change in value of each stock's holders"
      className={className}
    >
      <ol className={cn("gap-x-8", listClassName)}>
        {shown.map(({ code, issuerName, moves, net }) => (
          <li
            key={code}
            className="break-inside-avoid border-b border-border last:border-0"
          >
            <RefocusLink
              to={{ stock: code }}
              className="grid grid-cols-[3.5rem_minmax(0,1fr)_6.5rem] items-center gap-3 rounded-xs py-1.5 text-[13px] hover:bg-muted/50"
            >
              <span className="font-semibold">{code}</span>
              <span className="flex min-w-0 flex-col gap-1">
                <Bar
                  share={Math.abs(net) / most}
                  className={net < 0 ? "bg-down" : "bg-up"}
                />
                <span className="truncate text-[11px] leading-[14px] text-muted-foreground">
                  {issuerName} · {moves} {moves === 1 ? "move" : "moves"}
                </span>
              </span>
              <span className="text-right">
                <Delta value={net} size={rupiah} />
              </span>
            </RefocusLink>
          </li>
        ))}
      </ol>
    </Card>
  )
}

// Variant C's summary strip: the four summaries in one card, inline.
function SummaryStrip({ summary }: { summary: Summary }) {
  const { up, down, net } = summary.value
  return (
    <section
      aria-label="Day's summary"
      className={cn(
        kCard,
        "grid grid-cols-1 gap-4 divide-border sm:grid-cols-2 min-[150rem]:grid-cols-[auto_auto_minmax(0,1fr)_minmax(0,1.4fr)] min-[150rem]:divide-x"
      )}
    >
      <div className="flex flex-col gap-2 pr-4">
        <span className="text-[12px] text-muted-foreground">
          {num(summary.total)} holder moves
        </span>
        <div className="flex flex-wrap gap-1.5">
          {summary.tally.map(({ move, count }) => (
            <span
              key={move}
              className={cn(
                "rounded-xs px-2 py-1 text-[12px] font-semibold",
                MOVEMENT[move].text,
                MOVEMENT[move].chip
              )}
            >
              {MOVEMENT[move].label} <span className="num">{count}</span>
            </span>
          ))}
        </div>
      </div>
      <div className="flex gap-6 px-4">
        {(
          [
            [
              "Value up",
              <span key="up" className="num text-up">
                {rp(up)}
              </span>,
            ],
            [
              "Value down",
              <span key="down" className="num text-down">
                {rp(down)}
              </span>,
            ],
            ["Net", <Delta key="net" value={net} size={rupiah} />],
          ] as const
        ).map(([label, figure]) => (
          <div key={label} className="flex flex-col gap-1">
            <span className="text-[12px] text-muted-foreground">{label}</span>
            <span className="text-[20px] leading-7 font-[650]">{figure}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1.5 px-4 text-[13px]">
        {summary.origins.map(({ origin, net: originNet }) => (
          <div key={origin} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <OriginDot origin={origin} />
              {originLabel(origin)}
            </span>
            <Delta value={originNet} size={rupiah} />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-2 pl-4">
        <span className="text-[12px] text-muted-foreground">
          Top stocks by value
        </span>
        <div className="flex flex-wrap gap-1.5">
          {summary.stocks.slice(0, 8).map(({ code, net: stockNet }) => (
            <RefocusLink
              key={code}
              to={{ stock: code }}
              className="flex items-center gap-1.5 rounded-xs border border-border px-2 py-1 text-[12px] hover:bg-muted/50"
            >
              <span className="font-semibold">{code}</span>
              <Delta value={stockNet} size={rupiah} />
            </RefocusLink>
          ))}
        </div>
      </div>
    </section>
  )
}

// The start page's table row (start-page.tsx MoveRow).
type Row = Omit<Move, "name"> & {
  readonly id: string
  readonly name: string
  readonly holderName: string
}

// Variant C's extra columns, after the start page's own.
const extraColumns = (
  base: ReadonlyArray<KColumn<Row>>
): ReadonlyArray<KColumn<Row>> => [
  ...base.slice(0, 2),
  {
    key: "origin",
    label: "Origin",
    cell: ({ origin }) => (
      <span className="flex items-center gap-2 whitespace-nowrap">
        <OriginDot origin={origin ?? "unknown"} />
        {originLabel(origin ?? "unknown")}
      </span>
    ),
  },
  ...base.slice(2, 4),
  {
    key: "shareChange",
    label: "Lots",
    align: "right",
    cell: ({ shareChange }) => (
      <Delta value={shareChange} size={lotsChangeSize} />
    ),
  },
  base[4]!,
  {
    key: "stakeBefore",
    label: "Stake before",
    align: "right",
    cell: ({ stakeBefore }) =>
      stakeBefore === undefined ? "—" : Effect.runSync(percentOf(stakeBefore)),
  },
  ...base.slice(5),
]

const VARIANTS = [
  { key: "A", name: "Dashboard band" },
  { key: "B", name: "Three columns" },
  { key: "C", name: "Wide table" },
  { key: "now", name: "Today's layout" },
] as const
type Key = (typeof VARIANTS)[number]["key"]

export function StartLayoutPrototype({
  map,
  current,
  moves,
  mostHeld,
  columns,
}: {
  map: InvestorHarborView
  // Today's layout.
  current: ReactNode
  // The Day's holder moves card, with the columns and classes given.
  moves: (props: {
    columns?: ReadonlyArray<KColumn<Row>>
    className?: string
  }) => ReactNode
  // The Most ≥1% holders card, its list in the classes given.
  mostHeld: (props: { listClassName?: string; className?: string }) => ReactNode
  columns: ReadonlyArray<KColumn<Row>>
}) {
  const [variant, setVariant] = useVariant<Key>(
    VARIANTS.map(({ key }) => key),
    "A"
  )
  const summary = summaryOf(map.dayHolderMoves)
  const layouts: Record<Key, ReactNode> = {
    // A: the four summaries in a band across the top; under it the table
    // beside a rail of the two rankings, which stays in view as the table
    // scrolls.
    A: (
      <div className="mt-2 flex flex-col gap-4">
        <div className="grid grid-cols-1 items-stretch gap-4 sm:grid-cols-2 min-[100rem]:grid-cols-[1fr_1fr_1.3fr_1.3fr]">
          <MoveTally summary={summary} />
          <ValueInOut summary={summary} />
          <ForeignLocal summary={summary} />
          <TopStocks summary={summary} limit={5} />
        </div>
        <div className="grid grid-cols-1 items-start gap-4 min-[120rem]:grid-cols-[minmax(0,1fr)_26rem] min-[200rem]:grid-cols-[minmax(0,1fr)_minmax(0,56rem)]">
          {moves({})}
          <div className="flex min-w-0 flex-col gap-4 min-[120rem]:sticky min-[120rem]:top-4 min-[200rem]:grid min-[200rem]:grid-cols-2 min-[200rem]:items-start">
            <TopStocks summary={summary} limit={20} />
            {mostHeld({
              listClassName: "gap-x-8 sm:columns-2 min-[120rem]:columns-1",
            })}
          </div>
        </div>
      </div>
    ),
    // B: summaries stacked in a left column, the table in the middle, the
    // rankings on the right; on a laptop the summaries go above in pairs.
    B: (
      <div className="mt-2 grid grid-cols-1 items-start gap-4 min-[150rem]:grid-cols-[30rem_minmax(0,1fr)_32rem] min-[225rem]:grid-cols-[36rem_minmax(0,110rem)_minmax(0,1fr)]">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[150rem]:sticky min-[150rem]:top-4 min-[150rem]:grid-cols-1">
          <ValueInOut summary={summary} />
          <MoveTally summary={summary} />
          <ForeignLocal summary={summary} />
        </div>
        {moves({})}
        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 min-[150rem]:sticky min-[150rem]:top-4 min-[150rem]:grid-cols-1 min-[225rem]:grid-cols-2">
          <TopStocks summary={summary} limit={20} />
          {mostHeld({ listClassName: "gap-x-8" })}
        </div>
      </div>
    ),
    // C: one summary strip, the table across the whole width with more
    // columns, and the rankings side by side under it.
    C: (
      <div className="mt-2 flex flex-col gap-4">
        <SummaryStrip summary={summary} />
        {moves({ columns: extraColumns(columns) })}
        <div className="grid grid-cols-1 items-start gap-4 min-[100rem]:grid-cols-2">
          <TopStocks
            summary={summary}
            limit={24}
            listClassName="sm:columns-2 min-[200rem]:columns-3"
          />
          {mostHeld({
            listClassName: "gap-x-8 sm:columns-2 min-[200rem]:columns-3",
          })}
        </div>
      </div>
    ),
    now: current,
  }
  return (
    <>
      {layouts[variant]}
      <PrototypeSwitcher
        variants={VARIANTS}
        current={variant}
        onVariant={setVariant}
      />
    </>
  )
}
