// An above-5% holding's securities accounts, under its row in Holders (spec
// apinrdw/kumora#1053, "Holder rows"): a line per custodian, its broker's
// code in a chip when it has one, its name, and the shares there. A holding
// in scrip has no account, so no line, and no note says so.
import { Effect } from "effect"

import { shares } from "@/lib/format"
import type { BandHolder } from "@/lib/investor-harbor"
import { nodeId } from "@/lib/investor-harbor-ids"
import type { InvestorHarborCustodianLink } from "@/server/holdings/investor-harbor-schema"

import { usePoints } from "./pointing"

type Account = Pick<
  InvestorHarborCustodianLink,
  "custodian" | "broker" | "name" | "shares"
>

// The holding's accounts, each custodian once, most shares first.
const accountsOf = (
  holder: BandHolder,
  links: ReadonlyArray<InvestorHarborCustodianLink>
) =>
  Effect.sync(() => {
    const byId = new Map<string, Account>()
    for (const link of links) {
      if (link.code !== holder.code || link.holder !== holder.holder) continue
      const known = byId.get(link.custodian)
      byId.set(link.custodian, {
        ...link,
        shares: (known?.shares ?? 0) + link.shares,
      })
    }
    return [...byId.values()].sort(
      (a, b) => b.shares - a.shares || a.name.localeCompare(b.name)
    )
  })

function AccountLine({ account }: { account: Account }) {
  const points = usePoints(
    Effect.runSync(nodeId("custodian", account.custodian))
  )
  return (
    <li
      {...points}
      className="data-on:bg-selected -mx-1 flex items-center gap-2 rounded-xs px-1 py-0.5"
    >
      {account.broker !== undefined && (
        <span className="num bg-elevated text-secondary-text inline-flex h-[18px] shrink-0 items-center rounded-xs px-1.5 text-[11px] font-medium">
          {account.broker}
        </span>
      )}
      <span className="min-w-0 flex-1 wrap-anywhere">{account.name}</span>
      <span className="num shrink-0 whitespace-nowrap">
        {Effect.runSync(shares(account.shares))}
      </span>
    </li>
  )
}

export function AccountLines({
  holder,
  accounts,
  className,
}: {
  holder: BandHolder
  // Every above-5% holding's shares at each custodian, as read.
  accounts: ReadonlyArray<InvestorHarborCustodianLink>
  className?: string
}) {
  if (holder.band !== "5%") return null
  const lines = Effect.runSync(accountsOf(holder, accounts))
  if (lines.length === 0) return null
  return (
    <ul aria-label="Securities accounts" className={className}>
      {lines.map((account) => (
        <AccountLine key={account.custodian} account={account} />
      ))}
    </ul>
  )
}
