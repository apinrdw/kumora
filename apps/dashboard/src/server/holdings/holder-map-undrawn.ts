// What a stock focus's register report doesn't draw (spec apinrdw/kumora#835,
// user stories 17, 18 and 24): its rows that name no single person, and the
// newest report when it couldn't be read.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { type HolderKey, Month } from "@/domain/holdings"

import {
  PrintedRow,
  PUBLISHED_BY,
  REPORT,
  rowReader,
} from "./holder-map-owners.ts"
import {
  type Budgeted,
  drawable,
  DRAWABLE_STOCK,
  type Focus,
  type HolderMapLink,
  type HolderMapUndrawnRow,
  type HolderMapUnreadReport,
  OWNER_ROWS,
  storedRows,
} from "./holder-map-schema.ts"

// A stock focus's: the report's rows `OWNERS` leaves out, then the stock's
// newest failed read by the day that the report isn't newer than, through
// register_report_read_failed_by_stock. The rows' key is no column the map
// draws by, so one that isn't a holder key is kept, and matches no holder.
//
// A failed read whose earlier rows are kept is a report. One with no period,
// or with one after its publish day, reports the month before that day, when
// that month's reports are due. A disclosure's key starts with its publish
// time.
//
// Decision: a register report counts from its publish day
// (apps/dashboard/docs/adr/0154-a-register-report-counts-from-its-publish-day.md)
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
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
      CASE WHEN period <= substr(day, 1, 7) THEN period END AS period,
      CASE WHEN period <= substr(day, 1, 7) THEN period
        ELSE strftime('%Y-%m', day, 'start of month', '-1 month')
      END AS counted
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

// Both, of `UNDRAWN`'s rows; `holders` and `folded` are the row reader's.
export const undrawnOf = Effect.fnUntraced(function* (
  [rows = [], unreadRows = []]: ReadonlyArray<
    ReadonlyArray<Record<string, unknown>>
  >,
  holders: ReadonlyArray<HolderMapLink>,
  folded: ReadonlyMap<HolderKey, HolderKey>
) {
  const { holderOf, printedOf } = yield* rowReader(holders, folded)
  const undrawnRows: Array<HolderMapUndrawnRow> = []
  for (const row of yield* storedRows(UndrawnRow)(rows)) {
    const holder = yield* holderOf(row.name_key)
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
          } satisfies HolderMapUnreadReport as HolderMapUnreadReport),
  }
})
