// A broker code with its investor type after it, [F] in the foreign amber
// or [D] in the domestic blue, as the sweep log colours them; the code alone when
// the type isn't known, as for a plotted broker that didn't trade.
import type { BrokerCode, InvestorType } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"

import { INVESTOR_TEXT } from "@/components/market-live/investor-text"

const TYPE_NAME = {
  F: "Foreign",
  D: "Domestic",
} as const satisfies Record<InvestorType, string>

export function BrokerTag({
  broker,
  investorType,
}: {
  broker: BrokerCode
  investorType: InvestorType | undefined
}) {
  if (investorType === undefined) return broker
  return (
    <span className="inline-flex items-baseline gap-1">
      {broker}
      <span
        title={TYPE_NAME[investorType]}
        className={cn("text-[11px] font-medium", INVESTOR_TEXT[investorType])}
      >
        [{investorType}]
      </span>
    </span>
  )
}
