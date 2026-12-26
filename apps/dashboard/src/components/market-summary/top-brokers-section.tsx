import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { KDataTable, type KColumn } from "@/components/k/data-table"
import { compactIdr, rupiahShort } from "@/lib/format"
import type { DomesticForeign, Part, TopBroker } from "@/lib/market-summary"

import { DivergingBar } from "./diverging-bar"
import { CELL, LIST } from "./list-styles"
import { Net } from "./net"
import { SummarySection } from "./summary-section"

interface BrokerRow {
  readonly broker: string
  readonly net: number
  /** The largest net of any broker, which every bar is drawn against. */
  readonly most: number
  readonly buy: number
  readonly sell: number
  readonly domesticNet: number
  readonly foreignNet: number
}

const whole = ({ domestic, foreign }: DomesticForeign) => domestic + foreign

const compactWords = (n: number) => Effect.runSync(compactIdr(n))

const COLUMNS: ReadonlyArray<KColumn<BrokerRow>> = [
  {
    key: "broker",
    label: "Broker",
    className: CELL,
    cell: ({ broker }) => <span className="num font-[650]">{broker}</span>,
  },
  {
    key: "net",
    label: "Net",
    align: "right",
    description: "Value bought less value sold.",
    className: cn(CELL, "w-[32%]"),
    cell: ({ broker, net, most }) => (
      <DivergingBar
        label={`${broker} net`}
        value={net}
        most={most}
        format={compactWords}
      >
        <Net value={net} />
      </DivergingBar>
    ),
  },
  {
    key: "buy",
    label: "Buy",
    align: "right",
    className: CELL,
    cell: ({ buy }) => Effect.runSync(rupiahShort(buy)),
  },
  {
    key: "sell",
    label: "Sell",
    align: "right",
    className: CELL,
    cell: ({ sell }) => Effect.runSync(rupiahShort(sell)),
  },
  {
    key: "domesticNet",
    label: "D net",
    align: "right",
    description: "The part of its net traded for domestic investors.",
    className: CELL,
    cell: ({ domesticNet }) => <Net value={domesticNet} />,
  },
  {
    key: "foreignNet",
    label: "F net",
    align: "right",
    description: "The part of its net traded for foreign investors.",
    className: CELL,
    cell: ({ foreignNet }) => <Net value={foreignNet} />,
  },
]

/**
 * Top brokers: the broker codes with the most value bought plus sold across
 * every stock code on the day, each with its net as a bar from zero, its buy
 * and sell, and its net's domestic and foreign parts. Broker codes are not
 * links.
 */
export function TopBrokersSection({
  part,
  className,
}: {
  part: Part<ReadonlyArray<TopBroker>>
  className?: string
}) {
  return (
    <SummarySection
      id="top-brokers"
      title="Top brokers"
      note="By value bought plus sold"
      part={part}
      className={className}
    >
      {(brokers) => {
        const most = Math.max(
          0,
          ...brokers.map(({ net }) => Math.abs(whole(net)))
        )
        return (
          <KDataTable
            label="Top brokers by value bought plus sold"
            columns={COLUMNS}
            rows={brokers.map(({ broker, buy, sell, net }) => ({
              broker,
              net: whole(net),
              most,
              buy: whole(buy),
              sell: whole(sell),
              domesticNet: net.domestic,
              foreignNet: net.foreign,
            }))}
            getRowId={({ broker }) => broker}
            stickyFirst
            className={cn(
              LIST,
              // Ten rows, and an eleventh where it stands beside the sectors.
              "max-[88rem]:[&_tbody_tr:nth-child(n+11)]:hidden min-[88rem]:max-[160rem]:[&_tbody_tr:nth-child(n+12)]:hidden"
            )}
          />
        )
      }}
    </SummarySection>
  )
}
