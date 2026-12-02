// The side panel in place of the overview while a node is selected (spec
// apinrdw/kumora#893, "Side panel"): the node's holding at the focus, the
// securities accounts it is held in, and its other holdings or other
// holders, each a link that refocuses the map; "Center on" refocuses on it.
import {
  IconArrowLeft,
  IconExternalLink,
  IconFocusCentered,
} from "@tabler/icons-react"
import { Link } from "@tanstack/react-router"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { Ref } from "react"

import { KButton } from "@/components/k/button"
import { Delta } from "@/components/k/delta"
import { kFocus } from "@/components/k/styles"
import {
  Change,
  lotsChangeText,
  MoveChip,
  offListText,
  percentOf,
} from "@/components/stocks/holder-cells"
import { KSEI_TYPE_LABELS } from "@/domain/holdings"
import { lotsOfShares, rupiah, shares } from "@/lib/format"
import type { FocusView } from "@/lib/investor-harbor"
import type { NodeDetails, OtherHolding } from "@/lib/investor-harbor-details"
import {
  BAND_TITLE,
  type MapNode,
  ORIGIN_LABEL,
  type Refocus,
} from "@/lib/investor-harbor-graph"

import { valueChangeText } from "./holder-moves"
import { periodLabel } from "./ladder"
import { ShownMoveChip } from "./move-chip"
import { usePoints } from "./pointing"
import { RefocusLink } from "./refocus-link"

// What the node is: a holder's origin and type, a stock, an owner.
const kindOf = ({ kind, origin, investorType, ownerOnly }: MapNode) => {
  if (kind === "stock") return "Stock"
  if (ownerOnly) return "Ultimate beneficial owner"
  const about = [
    origin === undefined ? undefined : ORIGIN_LABEL[origin],
    investorType === undefined ? undefined : KSEI_TYPE_LABELS[investorType],
  ].filter((each) => each !== undefined)
  return about.length === 0 ? "Holder" : about.join(" · ")
}

// Where it stands at the focus: its band, or the Off list, and of what.
const whereOf = (node: MapNode, focus: FocusView) => {
  const at =
    focus.kind === "stock"
      ? `in ${focus.title}`
      : focus.kind === "holder"
        ? `held by ${focus.title}`
        : `through ${focus.title}`
  if (node.offList) return `Off list ${at}`
  if (node.band !== undefined) return `${BAND_TITLE[node.band]} ${at}`
  return node.ownerOnly ? "No stake on the map" : "A hop beyond the bands"
}

// The node as a heading names it: a stock's code and issuer.
function Title({ node }: { node: MapNode }) {
  if (node.kind !== "stock") return node.name
  return (
    <>
      {node.name}{" "}
      <span className="font-medium text-muted-foreground">
        {node.issuerName ?? "Issuer unknown"}
      </span>
    </>
  )
}

const STOCK_PAGE = cn(
  "border-strong bg-surface hover:bg-elevated inline-flex h-8 items-center gap-2 rounded-sm border px-2 text-xs leading-[18px] font-medium text-foreground transition-colors",
  kFocus
)

// Refocuses on the node, the focus going to it on the map, as Enter on it
// once refocused: the map keeps a node that stays drawn, and the panel is
// another.
const centerOn = (
  { id }: MapNode,
  refocus: Refocus,
  onRefocus: (refocus: Refocus) => void
) => {
  document
    .querySelector<SVGElement>(`[data-node="${CSS.escape(id)}"]`)
    ?.focus({ preventScroll: true })
  onRefocus(refocus)
}

function Actions({
  node,
  onRefocus,
}: {
  node: MapNode
  onRefocus: (refocus: Refocus) => void
}) {
  const { refocus } = node
  return (
    <div className="flex flex-wrap gap-2">
      {refocus !== undefined && (
        <KButton
          size="sm"
          icon={IconFocusCentered}
          onClick={() => centerOn(node, refocus, onRefocus)}
        >
          Center on {node.kind === "stock" ? node.name : node.label}
        </KButton>
      )}
      {refocus !== undefined && "stock" in refocus && (
        <Link
          to="/stocks/$code"
          params={{ code: refocus.stock }}
          className={STOCK_PAGE}
        >
          <IconExternalLink aria-hidden stroke={1.75} className="size-4" />
          Stock page
        </Link>
      )}
    </div>
  )
}

// The holder move's chip and what it changed: its % and lots, and the
// change's value at the close.
function Moved({ details }: { details: NodeDetails }) {
  const { holding, left } = details
  if (left !== undefined)
    return (
      <MoveChip
        move="off list"
        since={Effect.runSync(periodLabel(left.band, left.since))}
        offListTip={Effect.runSync(
          offListText(left.band === "5%" ? "daily" : "monthly")
        )}
      />
    )
  if (holding === undefined) return "—"
  const { move, moveValue } = holding
  return (
    <span className="flex flex-wrap items-baseline gap-x-2 text-[13px] font-medium">
      <ShownMoveChip move={holding.shownMove} />
      {move?.percentageChange !== undefined && (
        <Delta value={move.percentageChange / 100} />
      )}
      {move?.shareChange !== undefined && (
        <span className="num text-muted-foreground">
          <Change value={move.shareChange} text={lotsChangeText} /> lots
        </span>
      )}
      {moveValue !== undefined && (
        <span className="num text-muted-foreground">
          {Effect.runSync(valueChangeText(moveValue))}
        </span>
      )}
    </span>
  )
}

// Its stake, value, shares and move, two a row.
function Figures({
  details,
  focus,
}: {
  details: NodeDetails
  focus: FocusView
}) {
  const { node } = details
  const at = focus.kind === "stock" ? ` in ${focus.title}` : ""
  const items = [
    {
      term: `${node.offList ? "Last stake" : "Stake"}${at}`,
      value:
        node.stakeHundredths === undefined
          ? "—"
          : Effect.runSync(percentOf(node.stakeHundredths)),
    },
    {
      term: "Value at the close",
      value:
        node.value === undefined ? "—" : Effect.runSync(rupiah(node.value)),
    },
    {
      term: "Shares",
      value:
        node.shares === undefined ? "—" : Effect.runSync(shares(node.shares)),
    },
  ]
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border">
      {items.map(({ term, value }) => (
        <div key={term} className="bg-background px-3.5 py-2">
          <dt className="text-[12px] text-muted-foreground">{term}</dt>
          <dd className="num text-[16px] leading-6 font-semibold">{value}</dd>
        </div>
      ))}
      <div className="bg-background px-3.5 py-2">
        <dt className="text-[12px] text-muted-foreground">Holder move</dt>
        <dd className="leading-6">
          <Moved details={details} />
        </dd>
      </div>
    </dl>
  )
}

// The holding's securities accounts: a custodian's broker code, else Bank,
// its name and the lots there. The report lists them above 5% alone.
function Accounts({ details }: { details: NodeDetails }) {
  const { accounts, node } = details
  return (
    <section aria-labelledby="accounts" className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h3 id="accounts" className="text-[15px] font-semibold">
          Securities accounts
        </h3>
        {accounts.length > 0 && (
          <p className="text-[12px] text-muted-foreground">Custodian · lots</p>
        )}
      </div>
      {accounts.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3.5 py-3 text-[13px] text-muted-foreground">
          {node.band === "5%"
            ? "The day's above-5% report lists no account for it."
            : "The reports list securities accounts for above-5% holders only."}
        </p>
      ) : (
        <ul aria-label="Securities accounts" className="text-[13px]">
          {accounts.map((account) => (
            <li
              key={account.custodian}
              className="flex items-baseline gap-2.5 border-b border-border py-1.5 last:border-0"
            >
              <span className="bg-elevated text-secondary-text rounded-xs px-1.5 text-[11px] font-semibold">
                {account.broker ?? "Bank"}
              </span>
              <span className="min-w-0 flex-1 truncate">{account.name}</span>
              <span className="num whitespace-nowrap">
                {Effect.runSync(lotsOfShares(account.shares))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function OtherRow({ other }: { other: OtherHolding }) {
  const { node } = other
  const points = usePoints(node.id)
  return (
    <li
      {...points}
      className="data-on:bg-selected -mx-2 grid grid-cols-[3.75rem_minmax(0,1fr)] gap-x-2.5 rounded-xs px-2 py-1.5 hover:bg-muted/50"
    >
      <span className="num text-right font-semibold">
        {Effect.runSync(percentOf(other.stakeHundredths))}
      </span>
      <span className="min-w-0">
        <span className="flex flex-wrap items-baseline gap-x-2">
          {node.refocus === undefined ? (
            <span className="font-semibold">{node.name}</span>
          ) : (
            <RefocusLink to={node.refocus} className="font-semibold">
              {node.name}
            </RefocusLink>
          )}
          {node.kind === "stock" && (
            <span className="truncate text-[12px] text-muted-foreground">
              {node.issuerName ?? "Issuer unknown"}
            </span>
          )}
          {other.move !== undefined && other.move !== "unchanged" && (
            <ShownMoveChip move={other.move} />
          )}
        </span>
        {other.band !== undefined && (
          <span className="block text-[12px] text-muted-foreground">
            {BAND_TITLE[other.band]}
          </span>
        )}
      </span>
    </li>
  )
}

// Its other holdings, or its stock's other holders: what the map circles
// round it.
function Others({
  details,
  focus,
}: {
  details: NodeDetails
  focus: FocusView
}) {
  const { node, others } = details
  const holder = node.kind === "holder"
  const title =
    focus.kind === "custodian"
      ? holder
        ? "Its stocks through it"
        : "Its holders through it"
      : holder
        ? "Its other stocks"
        : "Its other holders"
  return (
    <section aria-labelledby="others" className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h3 id="others" className="text-[15px] font-semibold">
          {title}
        </h3>
        <p className="num text-[12px] text-muted-foreground">{others.length}</p>
      </div>
      {others.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3.5 py-3 text-[13px] text-muted-foreground">
          Nothing else on the lists.
        </p>
      ) : (
        <ul aria-label={title} className="text-[13px]">
          {others.map((other) => (
            <OtherRow key={other.node.id} other={other} />
          ))}
        </ul>
      )}
    </section>
  )
}

export function NodeDetailsView({
  details,
  focus,
  onBack,
  onRefocus,
  heading,
  columns,
}: {
  details: NodeDetails
  focus: FocusView
  onBack: () => void
  onRefocus: (refocus: Refocus) => void
  // Its heading, which takes the focus when the panel selected it.
  heading: Ref<HTMLHeadingElement>
  // The panel's columns on a wide screen.
  columns: string
}) {
  const { node } = details
  return (
    <>
      <div className="flex flex-col items-start gap-3">
        <KButton
          variant="ghost"
          size="sm"
          icon={IconArrowLeft}
          onClick={onBack}
          className="-ml-2"
        >
          Overview
        </KButton>
        <div>
          <h2
            id="investor-harbor-node"
            ref={heading}
            tabIndex={-1}
            className="text-[17px] font-semibold outline-none"
          >
            <Title node={node} />
          </h2>
          <p className="text-[12px] text-muted-foreground">
            {kindOf(node)} · {whereOf(node, focus)}
          </p>
        </div>
        <Actions node={node} onRefocus={onRefocus} />
      </div>
      <div className={cn("flex flex-col gap-5", columns)}>
        <div className="flex min-w-0 flex-col gap-5">
          <Figures details={details} focus={focus} />
          {details.holding !== undefined && <Accounts details={details} />}
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <Others details={details} focus={focus} />
        </div>
      </div>
    </>
  )
}
