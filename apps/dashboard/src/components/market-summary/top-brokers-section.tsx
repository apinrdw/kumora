import { Effect } from "effect"

import { KDataTable, type KColumn } from "@/components/k/data-table"
import { rupiah } from "@/lib/format"
import type { DomesticForeign, Part, TopBroker } from "@/lib/market-summary"

import { Net, NetWord } from "./net"
import { SummarySection } from "./summary-section"

// A figure's whole, over its D and F parts on a line of their own.
function Split({
  figure,
  net = false,
}: {
  figure: DomesticForeign
  net?: boolean
}) {
  const { domestic, foreign } = figure
  const total = domestic + foreign
  const part = (value: number) =>
    net ? <Net value={value} /> : Effect.runSync(rupiah(value))
  return (
    <div className="flex flex-col items-end gap-0.5">
      <span className="num font-medium">
        {part(total)}
        {net && <NetWord value={total} />}
      </span>
      <span className="num text-[12px] text-muted-foreground">
        D {part(domestic)} · F {part(foreign)}
      </span>
    </div>
  )
}

const COLUMNS: ReadonlyArray<KColumn<TopBroker>> = [
  {
    key: "broker",
    label: "Broker",
    cell: ({ broker }) => <span className="num font-[650]">{broker}</span>,
  },
  {
    key: "buy",
    label: "Buy",
    align: "right",
    description: "Value bought, with its domestic (D) and foreign (F) parts.",
    cell: ({ buy }) => <Split figure={buy} />,
  },
  {
    key: "sell",
    label: "Sell",
    align: "right",
    description: "Value sold, with its domestic (D) and foreign (F) parts.",
    cell: ({ sell }) => <Split figure={sell} />,
  },
  {
    key: "net",
    label: "Net",
    align: "right",
    description:
      "Value bought less value sold, with its domestic (D) and foreign (F) parts.",
    cell: ({ net }) => <Split figure={net} net />,
  },
]

/**
 * Top brokers: the ten broker codes with the most value bought plus sold
 * across every stock code on the day, each with its buy, sell and net split
 * into domestic and foreign parts. Broker codes are not links.
 */
export function TopBrokersSection({
  part,
}: {
  part: Part<ReadonlyArray<TopBroker>>
}) {
  return (
    <SummarySection
      id="top-brokers"
      title="Top brokers"
      note="By value bought plus sold"
      part={part}
      wide
    >
      {(brokers) => (
        <KDataTable
          label="Top brokers by value bought plus sold"
          columns={COLUMNS}
          rows={brokers}
          getRowId={({ broker }) => broker}
          density="compact"
          className="overflow-x-auto"
        />
      )}
    </SummarySection>
  )
}
