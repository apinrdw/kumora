// An above-5% holding's securities accounts, under its row in Holders (spec
// apinrdw/kumora#1053, "Holder rows"): a line per custodian, its broker's
// code in a chip when it has one, its name, and the shares there. A holding
// in scrip has no account, so no line, and no note says so.
import { Effect } from "effect"
import type { ReactNode } from "react"

import { BoundedRows } from "@/components/k/bounded-rows"
import { shares } from "@/lib/format"
import type { BandHolder } from "@/lib/investor-harbor"
import { nodeId } from "@/lib/investor-harbor-ids"
import type { InvestorHarborCustodianLink } from "@/server/holdings/investor-harbor-schema"

import { usePoints } from "./pointing"

type SecuritiesAccount = Pick<
  InvestorHarborCustodianLink,
  "custodian" | "broker" | "name" | "shares"
>

const holdingOf = ({ code, holder }: Pick<BandHolder, "code" | "holder">) =>
  Effect.succeed(`${code} ${holder}`)

// Each above-5% holding's accounts, each custodian once, most shares first,
// by `holdingOf`: one pass over the links, however many holdings.
export const securitiesAccountsByHolding = (
  links: ReadonlyArray<InvestorHarborCustodianLink>
) =>
  Effect.gen(function* () {
    const byHolding = new Map<string, Map<string, SecuritiesAccount>>()
    for (const link of links) {
      const holding = yield* holdingOf(link)
      const byId =
        byHolding.get(holding) ?? new Map<string, SecuritiesAccount>()
      byHolding.set(holding, byId)
      const known = byId.get(link.custodian)
      byId.set(link.custodian, {
        ...link,
        shares: (known?.shares ?? 0) + link.shares,
      })
    }
    return new Map(
      Array.from(
        byHolding,
        ([holding, byId]): [string, Array<SecuritiesAccount>] => [
          holding,
          [...byId.values()].sort(
            (a, b) => b.shares - a.shares || a.name.localeCompare(b.name)
          ),
        ]
      )
    )
  })

// A holder's accounts in `securitiesAccountsByHolding`: an above-5% holding's alone.
export const securitiesAccountsOf = (
  holder: BandHolder,
  byHolding: ReadonlyMap<string, ReadonlyArray<SecuritiesAccount>>
) =>
  Effect.map(holdingOf(holder), (holding) =>
    holder.band === "5%" ? (byHolding.get(holding) ?? []) : []
  )

function SecuritiesAccountLine({ account }: { account: SecuritiesAccount }) {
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

export function SecuritiesAccountLines({
  accounts,
  bound,
  className,
}: {
  // The holding's, from `securitiesAccountsOf`.
  accounts: ReadonlyArray<SecuritiesAccount>
  // How many the server renders: what the rows above left of their one bound.
  bound: number
  className?: string
}) {
  if (accounts.length === 0) return null
  return (
    <ul aria-label="Securities accounts" className={className}>
      {/* Decision: a page renders a list of stored rows through BoundedRows
          (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md) */}
      <BoundedRows rows={accounts} bound={bound}>
        {(account): ReactNode => (
          <SecuritiesAccountLine key={account.custodian} account={account} />
        )}
      </BoundedRows>
    </ul>
  )
}
