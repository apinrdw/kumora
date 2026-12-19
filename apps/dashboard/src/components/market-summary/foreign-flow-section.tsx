import { Link } from "@tanstack/react-router"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { KDataTable, type KColumn } from "@/components/k/data-table"
import { kFocus } from "@/components/k/styles"
import { compactIdr, directionTone, rupiah } from "@/lib/format"
import type { CodeForeignFlow, ForeignFlow, Part } from "@/lib/market-summary"

import { SummarySection } from "./summary-section"

// A net is a balance: its sign and colour, no triangle (dashboard ADR 0168).
function Net({ value }: { value: number }) {
  return (
    <span className={Effect.runSync(directionTone(value))}>
      {Effect.runSync(compactIdr(value))}
    </span>
  )
}

// The net's direction in words, beside its sign and colour.
const netWord = (net: number) =>
  net > 0 ? "net buy" : net < 0 ? "net sell" : "balanced"

const COLUMNS: ReadonlyArray<KColumn<CodeForeignFlow>> = [
  {
    key: "code",
    label: "Code",
    cell: ({ code }) => (
      <Link
        to="/stocks/$code"
        params={{ code }}
        className={cn("num font-[650] hover:underline", kFocus)}
      >
        {code}
      </Link>
    ),
  },
  {
    key: "buy",
    label: "Buy",
    align: "right",
    cell: ({ buy }) => Effect.runSync(rupiah(buy)),
  },
  {
    key: "sell",
    label: "Sell",
    align: "right",
    cell: ({ sell }) => Effect.runSync(rupiah(sell)),
  },
  {
    key: "net",
    label: "Net",
    align: "right",
    cell: ({ net }) => <Net value={net} />,
  },
]

function FlowList({
  label,
  rows,
}: {
  label: string
  rows: ReadonlyArray<CodeForeignFlow>
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <h3 className="text-[13px] font-medium">{label}</h3>
      <KDataTable
        label={label}
        columns={COLUMNS}
        rows={rows}
        getRowId={({ code }) => code}
        density="compact"
        className="overflow-x-auto"
      />
    </div>
  )
}

/**
 * Foreign flow: foreign investors' buy, sell and net value on the day, and
 * the codes with the ten largest foreign net buys and net sells.
 */
export function ForeignFlowSection({ part }: { part: Part<ForeignFlow> }) {
  return (
    <SummarySection
      id="foreign-flow"
      title="Foreign flow"
      note="Regular board and auctions"
      part={part}
      wide
    >
      {({ buy, sell, net, netBuys, netSells }) => (
        <div className="flex min-w-0 flex-col gap-4">
          <dl className="grid grid-cols-3 gap-3">
            {(
              [
                ["Buy", Effect.runSync(rupiah(buy))],
                ["Sell", Effect.runSync(rupiah(sell))],
                [
                  "Net",
                  <>
                    <Net value={net} />
                    <span className="ml-1.5 font-sans text-[12px] font-normal text-muted-foreground">
                      {netWord(net)}
                    </span>
                  </>,
                ],
              ] as const
            ).map(([name, figure]) => (
              <div key={name} className="flex min-w-0 flex-col gap-0.5">
                <dt className="text-secondary-text text-xs">{name}</dt>
                <dd className="num text-xl leading-7 font-semibold">
                  {figure}
                </dd>
              </div>
            ))}
          </dl>
          <div className="grid min-w-0 gap-4 min-[64rem]:grid-cols-2">
            <FlowList label="Largest net buys" rows={netBuys} />
            <FlowList label="Largest net sells" rows={netSells} />
          </div>
        </div>
      )}
    </SummarySection>
  )
}
