// What a stock focus's register report doesn't draw (spec apinrdw/kumora#835,
// user stories 17, 18 and 24): its rows that name no single person, and the
// newest report when it couldn't be read.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { Month } from "@/domain/holdings"

import {
  COUNTED_MONTH,
  FOUND_MONTH,
} from "../register-reports/counted-month.ts"
import type { HolderIn } from "./investor-harbor-drawn-as.ts"
import {
  PrintedRow,
  PUBLISHED_BY,
  REPORT,
  rowReader,
} from "./investor-harbor-owners.ts"
import {
  type Budgeted,
  drawable,
  DRAWABLE_STOCK,
  type Focus,
  type InvestorHarborLink,
  type InvestorHarborUndrawnRow,
  type InvestorHarborUnreadReport,
  OWNER_ROWS,
  storedRows,
} from "./investor-harbor-schema.ts"

// A stock focus's: the report's rows `OWNERS` leaves out, then the stock's
// newest failed read by the day that the report isn't newer than, through
// register_report_read_failed_by_stock. The rows' key is no column the map
// draws by, so one that isn't a holder key is kept, and matches no holder.
//
// A failed read whose earlier rows are kept is a report, of the month it
// counts in. A disclosure's key starts with its publish time.
//
// Decision: a register report counts from its publish day
// (apps/dashboard/docs/adr/0159-a-register-report-counts-from-its-publish-day.md)
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
//
// Decision: a register report's row is drawn only when its name reads as one person's
// (apps/dashboard/docs/adr/0160-a-register-reports-row-is-drawn-only-when-its-name-reads-as-one-persons.md)
const STOCK_UNDRAWN: ReadonlyArray<Budgeted> = [
  {
    sql: `${REPORT}
  SELECT stock_code, name, holder_key AS name_key, direct, route, percentage,
    percentage_thousandths
  FROM report JOIN register_report_owner USING (disclosure_key)
  WHERE NOT (one_person = 1
    AND ${drawable({ code: "stock_code", key: "holder_key" })})
  ORDER BY number
  LIMIT ${OWNER_ROWS}`,
    rows: OWNER_ROWS,
  },
  {
    sql: `${REPORT},
  unread AS (
    SELECT disclosure_key, stock_code, day,
      ${FOUND_MONTH} AS period, ${COUNTED_MONTH} AS counted
    FROM register_report_read
    WHERE stock_code = ?2 AND outcome = 'failed' AND ${DRAWABLE_STOCK}
      AND day <= ${PUBLISHED_BY}
      AND disclosure_key NOT IN (
        SELECT disclosure_key FROM register_report WHERE stock_code = ?2
      )
    ORDER BY counted DESC, disclosure_key DESC
    LIMIT 1
  )
  SELECT stock_code, period, day FROM unread
  WHERE NOT EXISTS (
    SELECT 1 FROM report
    WHERE (report.period, report.disclosure_key)
      > (unread.counted, unread.disclosure_key)
  )`,
    rows: 1,
  },
]

// A focus's, after its owners.
export const UNDRAWN: Record<Focus["kind"], ReadonlyArray<Budgeted>> = {
  stock: STOCK_UNDRAWN,
  holder: [],
  custodian: [],
}

const UndrawnRow = Schema.Struct({
  ...PrintedRow.fields,
  name_key: Schema.String,
})

const UnreadRow = Schema.Struct({
  stock_code: StockCode,
  period: Schema.NullOr(Month),
  day: WibDate,
})

// Both, of `UNDRAWN`'s rows; `holders` are the stock's.
export const undrawnOf = Effect.fnUntraced(function* (
  [rows = [], unreadRows = []]: ReadonlyArray<
    ReadonlyArray<Record<string, unknown>>
  >,
  holders: ReadonlyArray<InvestorHarborLink>,
  holderIn: HolderIn
) {
  const printedOf = yield* rowReader(holders)
  const undrawnRows: Array<InvestorHarborUndrawnRow> = []
  for (const row of yield* storedRows(UndrawnRow)(rows)) {
    const holder = yield* holderIn(row.stock_code, row.name_key)
    undrawnRows.push({ ...(yield* printedOf(row, holder)), holder })
  }
  const [unread] = yield* storedRows(UnreadRow)(unreadRows)
  return {
    undrawnRows,
    unreadReport:
      unread === undefined
        ? undefined
        : ({
            period: unread.period ?? undefined,
            day: unread.day,
          } satisfies InvestorHarborUnreadReport as InvestorHarborUnreadReport),
  }
})
