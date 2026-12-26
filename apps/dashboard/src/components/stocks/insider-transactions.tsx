// A row of the Insider tab opened to its transactions (spec
// apinrdw/kumora#1177, ticket #1178): the button that opens it, and the list,
// under the row in the table and inside the card.
import { IconChevronDown } from "@tabler/icons-react"
import { useHydrated } from "@tanstack/react-router"
import { TooltipTrigger } from "@ui-sdk/react/tooltip"
import { cn } from "@workspace/ui/lib/utils"
import { Array as Arr, Effect } from "effect"
import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from "react"

import { kFocus } from "@/components/k/styles"
import { TransactionBrokers } from "@/components/stocks/insider-brokers"
import { day, PLAIN_TRIGGER, type Tip } from "@/components/stocks/insider-cells"
import { reportKey } from "@/domain/ownership-changes"
import { lotsOfShares, NONE, plain, price, SIGN_INK } from "@/lib/format"
import type { FiledTabRow } from "@/server/ownership-changes/insider-tab"
import type { InsiderTransaction } from "@/server/ownership-changes/transactions"

type OpenRow = Pick<
  FiledTabRow,
  "disclosure" | "number" | "holder" | "day" | "purposes" | "transactions"
>

const keyOf = (row: OpenRow) => reportKey(row.disclosure, row.number)

// The rows open, in a context: a table's cell, which reads only its row, then
// draws its button as the row opens without the other cells drawing again.
const Opened = createContext<{
  readonly rows: ReadonlySet<string>
  readonly toggle: (key: string) => void
}>({ rows: new Set(), toggle: () => {} })

export function OpenedRows({ children }: { children: ReactNode }) {
  const [rows, setRows] = useState<ReadonlySet<string>>(new Set())
  const opened = useMemo(
    () => ({
      rows,
      toggle: (key: string) =>
        setRows((before) => {
          const after = new Set(before)
          if (!after.delete(key)) after.add(key)
          return after
        }),
    }),
    [rows]
  )
  return <Opened value={opened}>{children}</Opened>
}

// Whether a row is open.
export const useIsOpened = () => {
  const { rows } = useContext(Opened)
  return (row: OpenRow) => rows.has(Effect.runSync(keyOf(row)))
}

// Opens and closes the row's transactions: a chevron alone, or beside their
// number where there is room. None for a row without any.
export function TransactionsToggle({
  row,
  counted = false,
}: {
  row: OpenRow
  counted?: boolean
}) {
  const hydrated = useHydrated()
  const { rows, toggle } = useContext(Opened)
  const { length } = row.transactions
  if (length === 0) return null
  const key = Effect.runSync(keyOf(row))
  const count = `${Effect.runSync(plain(length))} transaction${length === 1 ? "" : "s"}`
  return (
    <button
      type="button"
      disabled={!hydrated}
      aria-expanded={rows.has(key)}
      aria-label={`${count} of ${row.holder}, ${Effect.runSync(day(row.day))}`}
      onClick={() => toggle(key)}
      className={cn(
        "group text-secondary-text inline-flex h-6 min-w-6 cursor-pointer items-center justify-center gap-1 rounded-xs hover:text-foreground",
        kFocus
      )}
    >
      {counted && count}
      <IconChevronDown
        aria-hidden
        stroke={1.75}
        className="size-4 group-aria-expanded:rotate-180 motion-safe:transition-transform"
      />
    </button>
  )
}

// The button and, once open, the list on a row's card.
export function CardTransactions({ row, tip }: { row: OpenRow; tip: Tip }) {
  const isOpened = useIsOpened()
  if (row.transactions.length === 0) return null
  return (
    <div className="flex flex-col items-start gap-1 border-t border-border pt-2">
      <TransactionsToggle row={row} counted />
      {isOpened(row) && <Transactions row={row} tip={tip} />}
    </div>
  )
}

// The transactions of one table. A long list takes as many tables side by
// side as fit, each with its own header: a wide screen reads it at a glance,
// and a narrow one meets the header again as it scrolls.
const TABLE_ROWS = 20

// The columns on one line where the list is 40rem wide, and on two below: the
// day over the side, the lots and the price over the broker and the purpose.
const LINE =
  "grid items-baseline gap-x-2 border-b border-border py-1 grid-cols-[5.25rem_5rem_minmax(0,1fr)_4.5rem] @min-[40rem]:grid-cols-[6rem_3rem_7.5rem_5rem_7rem_minmax(0,1fr)] @min-[40rem]:gap-x-3"

const ONE_LINE = "@min-[40rem]:col-auto @min-[40rem]:row-auto"
const COLUMNS = [
  { label: "Day", className: cn("num col-start-1 row-start-1", ONE_LINE) },
  { label: "Side", className: cn("col-start-1 row-start-2", ONE_LINE) },
  {
    label: "Lots",
    className: cn(
      "num col-span-2 col-start-2 row-start-1 text-right",
      ONE_LINE
    ),
  },
  {
    label: "Price",
    className: cn("num col-start-4 row-start-1 text-right", ONE_LINE),
  },
  {
    label: "Broker",
    // Off the price, which ends where it starts.
    className: cn("col-start-2 row-start-2 @min-[40rem]:pl-2", ONE_LINE),
  },
  {
    label: "Purpose",
    className: cn("col-span-2 col-start-3 row-start-2", ONE_LINE),
  },
] as const

const SIDE = {
  buy: { label: "Buy", tone: SIGN_INK.positive.text },
  sell: { label: "Sell", tone: SIGN_INK.negative.text },
  other: { label: "Other", tone: "text-muted-foreground" },
} as const satisfies Record<
  InsiderTransaction["kind"],
  { label: string; tone: string }
>

// Every transaction of a row as filed, in the filing's order. A row opens in
// the browser alone, so the server's render never holds the list, however
// long.
export function Transactions({ row, tip }: { row: OpenRow; tip: Tip }) {
  return (
    // A size container takes no width from its content, so a long purpose
    // never widens the columns of the table it opens in.
    <div
      role="group"
      aria-label={`Transactions of ${row.holder}, ${Effect.runSync(day(row.day))}`}
      className="@container w-full text-[13px] leading-[18px] whitespace-normal"
    >
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,40rem),1fr))] items-start gap-x-8 gap-y-3">
        {Arr.chunksOf(row.transactions, TABLE_ROWS).map(
          (transactions, index) => (
            <TransactionTable
              key={index}
              transactions={transactions}
              before={index * TABLE_ROWS}
              row={row}
              tip={tip}
            />
          )
        )}
      </div>
    </div>
  )
}

function TransactionTable({
  transactions,
  before,
  row,
  tip,
}: {
  transactions: ReadonlyArray<InsiderTransaction>
  before: number
  row: OpenRow
  tip: Tip
}) {
  return (
    <table
      aria-label={`Transactions ${before + 1} to ${before + transactions.length}`}
      className="block min-w-0"
    >
      <thead className="block">
        <tr className={cn(LINE, "text-xs text-muted-foreground")}>
          {COLUMNS.map(({ label, className }) => (
            <th
              key={label}
              scope="col"
              className={cn("p-0 text-left font-[450]", className, "font-sans")}
            >
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="block">
        {transactions.map((transaction, index) => (
          <TransactionLine
            key={index}
            transaction={transaction}
            row={row}
            tip={tip}
          />
        ))}
      </tbody>
    </table>
  )
}

function TransactionLine({
  transaction,
  row,
  tip,
}: {
  transaction: InsiderTransaction
  row: OpenRow
  tip: Tip
}) {
  const side = SIDE[transaction.kind]
  const cells: Record<(typeof COLUMNS)[number]["label"], ReactNode> = {
    Day: Effect.runSync(day(transaction.day)),
    Side: <span className={side.tone}>{side.label}</span>,
    Lots: <Lots shares={transaction.shares} tip={tip} />,
    Price:
      transaction.price === undefined
        ? NONE
        : Effect.runSync(price(transaction.price)),
    Broker: (
      <TransactionBrokers
        filed={
          transaction.kind === "other" || transaction.day === undefined
            ? undefined
            : {
                disclosure: row.disclosure,
                number: row.number,
                side: transaction.kind,
                day: transaction.day,
              }
        }
        broker={transaction.broker}
        tip={tip}
      />
    ),
    Purpose:
      transaction.purpose === undefined
        ? NONE
        : (row.purposes[transaction.purpose] ?? NONE),
  }
  return (
    <tr className={LINE}>
      {COLUMNS.map(({ label, className }) => (
        <td key={label} className={cn("min-w-0 p-0 wrap-anywhere", className)}>
          {cells[label]}
        </td>
      ))}
    </tr>
  )
}

// Lots, and the exact shares as filed on hover or focus.
function Lots({ shares, tip }: { shares: number | undefined; tip: Tip }) {
  if (shares === undefined) return NONE
  return (
    <TooltipTrigger
      controller={tip}
      payload={`${Effect.runSync(plain(shares))} shares as filed`}
      className={PLAIN_TRIGGER}
    >
      {Effect.runSync(lotsOfShares(shares))}
    </TooltipTrigger>
  )
}
