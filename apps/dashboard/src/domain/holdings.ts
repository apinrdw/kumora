// Parsed holdings' vocabulary, shared by the server's reads and the stock
// page: origins, the 39 investor classifications and KSEI's 9 investor
// types.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

// A report month as a URL or a server function spells it, `YYYY-MM`: a
// classification, investor-type or above-1% report's month.
export const Month = Schema.String.check(
  Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])$/)
).pipe(Schema.brand("Month"))
export type Month = typeof Month.Type

// The month of a report's data date, `YYYY-MM-DD`.
export const monthOf = (dataDate: string) =>
  Effect.sync(() => Month.make(dataDate.slice(0, 7)))

// The month `by` months after `month`, or before it.
export const monthAfter = (month: Month, by = 1) =>
  Effect.sync(() => {
    const months =
      Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by
    const year = String(Math.floor(months / 12)).padStart(4, "0")
    return Month.make(`${year}-${String((months % 12) + 1).padStart(2, "0")}`)
  })

// Whether holdings are local or foreign: KSEI's holdings always are, and a
// split classification report month's.
export const SplitOrigin = Schema.Literals(["local", "foreign"])
export type SplitOrigin = typeof SplitOrigin.Type

// Holdings' origin: combined is a classification report's local and foreign
// together, or all it reports before the split.
export const Origin = Schema.Literals([...SplitOrigin.literals, "combined"])
export type Origin = typeof Origin.Type

// KSEI's 9 investor types, in the stock page's order.
export const KSEI_TYPES = [
  "ID",
  "CP",
  "MF",
  "IB",
  "IS",
  "SC",
  "PF",
  "FD",
  "OT",
] as const
export const KseiType = Schema.Literals(KSEI_TYPES)
export type KseiType = typeof KseiType.Type

// An above-1% report's CONTROLLER_OR_AFFILIATE, published from Oct 2026:
// the stock's controller or an affiliate of it. The CHECK on
// above_1_holding.controller (holdings-migrations/0007_above_1.sql) lists
// the same two.
export const Controller = Schema.Literals(["controller", "affiliate"])
export type Controller = typeof Controller.Type

export const KSEI_TYPE_LABELS: Record<KseiType, string> = {
  ID: "Individual",
  CP: "Corporate",
  MF: "Mutual fund",
  IB: "Financial institution",
  IS: "Insurance",
  SC: "Securities company",
  PF: "Pension fund",
  FD: "Foundation",
  OT: "Others",
}

// The 39 investor classifications, by the slug parsed holdings store, each
// with its label, its header label as both classification report layouts
// print it (once lowercased and with any `Local_`/`Foreign_` prefix dropped),
// and its KSEI investor type.
// The owner's fixed 39 → 9 mapping, from the prototype; it never
// reconciles with KSEI's own type totals. See apinrdw/kumora#354.
export const CLASSIFICATIONS = {
  bank: {
    label: "Bank",
    header: "bank",
    type: "IB",
  },
  government: {
    label: "Government",
    header: "government",
    type: "OT",
  },
  private_equity: {
    label: "Private equity",
    header: "private equity",
    type: "CP",
  },
  trustee_bank: {
    label: "Trustee bank",
    header: "trustee bank",
    type: "IB",
  },
  venture_capital: {
    label: "Venture capital",
    header: "venture capital",
    type: "CP",
  },
  private_bank: {
    label: "Private bank",
    header: "private bank",
    type: "IB",
  },
  exchange_traded_funds: {
    label: "Exchange traded funds",
    header: "exchange traded funds",
    type: "MF",
  },
  investment_manager: {
    label: "Investment manager",
    header: "investment manager",
    type: "SC",
  },
  investment_advisors: {
    label: "Investment advisors",
    header: "investment advisors",
    type: "OT",
  },
  brokerage_firms: {
    label: "Brokerage firms",
    header: "brokerage firms",
    type: "SC",
  },
  hedge_fund: {
    label: "Hedge fund",
    header: "hedge fund",
    type: "MF",
  },
  sovereign_wealth_fund: {
    label: "Sovereign wealth fund",
    header: "sovereign wealth fund",
    type: "OT",
  },
  capital_market_supporting: {
    label: "Capital market support institutions",
    header: "capital market supporting institutions and professions",
    type: "OT",
  },
  cv_limited_partnership: {
    label: "CV / limited partnership",
    header: "commanditaire vennootschap (cv) or limited partnership",
    type: "CP",
  },
  firm: {
    label: "Firm",
    header: "firm",
    type: "CP",
  },
  investment_fund_selling_agent: {
    label: "Investment fund selling agent",
    header: "investment fund selling agent",
    type: "OT",
  },
  peer_to_peer_lending: {
    label: "Peer to peer lending",
    header: "peer to peer lending",
    type: "CP",
  },
  permanent_establishment: {
    label: "Permanent establishment",
    header: "permanent establishment",
    type: "CP",
  },
  sole_proprietorship: {
    label: "Sole proprietorship",
    header: "sole proprietorship",
    type: "CP",
  },
  corporate: {
    label: "Corporate",
    header: "corporate",
    type: "CP",
  },
  association: {
    label: "Associations / social organisations",
    header: "association/social organizations",
    type: "OT",
  },
  state_owned_enterprises: {
    label: "State owned enterprises",
    header: "state owned enterprises",
    type: "CP",
  },
  central_bank: {
    label: "Central bank",
    header: "central bank",
    type: "OT",
  },
  state_owned_company: {
    label: "State owned company",
    header: "state owned company",
    type: "CP",
  },
  diocese: {
    label: "Diocese",
    header: "diocese",
    type: "OT",
  },
  conference: {
    label: "Conference",
    header: "conference",
    type: "OT",
  },
  congregation: {
    label: "Congregation",
    header: "congregation",
    type: "OT",
  },
  cooperatives: {
    label: "Cooperatives",
    header: "cooperatives",
    type: "IB",
  },
  international_organization: {
    label: "International organization",
    header: "international organization",
    type: "OT",
  },
  political_parties: {
    label: "Political parties",
    header: "political parties",
    type: "OT",
  },
  partnership: {
    label: "Partnership",
    header: "partnership",
    type: "CP",
  },
  educational_institution: {
    label: "Educational institution",
    header: "educational institution",
    type: "FD",
  },
  mutual_funds: {
    label: "Mutual funds",
    header: "mutual funds (mf)",
    type: "MF",
  },
  securities_company: {
    label: "Securities company",
    header: "securities company (sc)",
    type: "SC",
  },
  pension_funds: {
    label: "Pension funds",
    header: "pension funds (pf)",
    type: "PF",
  },
  financial_institutional: {
    label: "Financial institutions",
    header: "financial institutional (ib)",
    type: "IB",
  },
  insurance: {
    label: "Insurance",
    header: "insurance (is)",
    type: "IS",
  },
  foundation: {
    label: "Foundation",
    header: "foundation (fd)",
    type: "FD",
  },
  individual: {
    label: "Individual",
    header: "individual (id)",
    type: "ID",
  },
} as const satisfies Record<
  string,
  {
    readonly label: string
    readonly header: string
    readonly type: KseiType
  }
>
export const Classification = Schema.Literals(
  Object.keys(CLASSIFICATIONS) as ReadonlyArray<keyof typeof CLASSIFICATIONS>
)
export type Classification = typeof Classification.Type

// What Investor Tides shows: Daily is above-5% holders by trading day,
// Monthly ≥1% holders by above-1% report month.
export const MOVE_KINDS = ["daily", "monthly"] as const
export type MoveKind = (typeof MOVE_KINDS)[number]

// Which period of a kind Investor Tides shows: a trading day of Daily, or an
// above-1% report month of Monthly; absent for the newest parsed.
export const MovesSelection = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("daily"),
    day: Schema.optional(WibDate),
  }),
  Schema.Struct({
    kind: Schema.Literal("monthly"),
    month: Schema.optional(Month),
  }),
])
export type MovesSelection = typeof MovesSelection.Type

// The periods Investor Tides' strip shows of each kind, newest last, each
// with one before it.
export const STRIP_PERIODS = {
  daily: 60,
  monthly: 12,
} as const satisfies Record<MoveKind, number>

// The stake, in % of listed shares, under which each kind's report lists no
// holder.
export const REPORT_THRESHOLD = {
  daily: 5,
  monthly: 1,
} as const satisfies Record<MoveKind, number>

// The shares a move counts toward its stock's tide: an Up's or a Down's
// change, a crossing's stake above the report's threshold only, a
// Transfer's none. `stake` is % × 100 on each side it is listed; a crossing
// listed on neither side counts none. The strip's SQL
// (server/holdings/investor-tides.ts) counts the same.
//
// Decision: a crossing counts toward the tide only above the report's
// threshold (apps/dashboard/docs/adr/0167-a-crossing-counts-toward-the-tide-only-above-the-reports-threshold.md)
export const tideShares = (
  kind: MoveKind,
  move: "new" | "up" | "down" | "transfer" | "off list",
  shareChange: number,
  stake: { readonly before?: number; readonly now?: number }
) =>
  Effect.sync(() => {
    if (move === "transfer") return 0
    if (move === "up" || move === "down") return shareChange
    const crossed = move === "new" ? stake.now : stake.before
    if (crossed === undefined || crossed <= 0) return 0
    return (
      shareChange * Math.max(0, 1 - (REPORT_THRESHOLD[kind] * 100) / crossed)
    )
  })

// A holder's shares and % × 100 on one above-5% list.
interface ListedStake {
  readonly shares: number
  readonly hundredths: number
}

// Whether a holder's shares were restated between two above-5% lists, by a
// stock dividend or a split nobody listed, and not traded: they change by over
// 1% and its percentage is the same to two decimals. No trade does that at 5%
// or more. A split the corporate actions hold is taken out first, which tells
// what a holder also traded (share-splits.ts).
//
// Decision: Holder moves are derived at parse time
// (apps/dashboard/docs/adr/0134-holder-moves-are-derived-at-parse-time.md)
export const isRestated = (before: ListedStake, now: ListedStake) =>
  Effect.succeed(
    before.hundredths === now.hundredths &&
      Math.abs(now.shares - before.shares) > before.shares / 100
  )

// The periods a holder's Trend covers, on Major holders, Daily holders and
// Investor Tides alike, ending at the selected one. Its oldest bar compares
// with the period before them.
export const TREND_PERIODS = 20

// The longest published name the parses take (ADR 0045).
export const NAME_LENGTH = 256

// A key made of a published name: never blank, and at most as long as the
// name.
const NameKey = Schema.String.check(
  Schema.isPattern(/\S/),
  Schema.isMaxLength(NAME_LENGTH)
)

// A holder's name as matched across periods, stocks and reports
// (server/holdings/holder-key.ts): its words upper-cased, sorted, with
// punctuation, legal forms, titles and degrees dropped.
export const HolderKey = NameKey.pipe(Schema.brand("HolderKey"))
export type HolderKey = typeof HolderKey.Type

// Whether a key is one word: an ultimate beneficial owner's is then matched within the
// stock reporting it alone, since two people of one word are more likely two.
// SEVERAL_WORDS (server/holdings/investor-harbor-reported.ts) says it in SQL.
//
// Decision: a one-word ultimate beneficial owner is matched within its stock
// (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
export const isOneWord = (key: HolderKey) => Effect.succeed(!key.includes(" "))

// A custodian as one Investor Harbor node across stocks
// (server/holdings/investor-harbor-custodians.ts, `custodianOf`): its broker
// code, or, with none, `NAME:` and its name keyed as a holder's name is,
// so up to that prefix longer than a name.
export const CustodianId = Schema.String.check(
  Schema.isPattern(/\S/),
  Schema.isMaxLength(NAME_LENGTH + "NAME:".length)
).pipe(Schema.brand("CustodianId"))
export type CustodianId = typeof CustodianId.Type

// What Investor Harbor is drawn around: a stock, a holder, a custodian, or
// nothing, which reads its periods alone. It is drawn as of the latest trading
// day.
//
// Decision: Investor Harbor shows only the latest trading day
// (apps/dashboard/docs/adr/0189-investor-harbor-shows-only-the-latest-trading-day.md)
export const InvestorHarborQuery = Schema.Struct({
  focus: Schema.UndefinedOr(
    Schema.Union([
      Schema.Struct({ kind: Schema.Literal("stock"), code: StockCode }),
      Schema.Struct({
        kind: Schema.Literal("holder"),
        key: HolderKey,
        // For a one-word key: that stock's ultimate beneficial owner, not the
        // holder of the key in any stock. Any other key takes none.
        of: Schema.optional(StockCode),
      }),
      Schema.Struct({ kind: Schema.Literal("custodian"), id: CustodianId }),
    ])
  ),
})
export type InvestorHarborQuery = typeof InvestorHarborQuery.Type
