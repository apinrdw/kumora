// The month a register report's read counts in, in SQL over a row of
// register_report_read: the one rule of the coverage (coverage.ts) and of
// Investor Harbor's unread report (../holdings/investor-harbor-undrawn.ts).

// The month the read found. NULL when it ended before finding one, or found
// one after the publish day, which no report of that day can report.
export const FOUND_MONTH =
  "CASE WHEN period <= substr(day, 1, 7) THEN period END"

// That month, else the one before the publish day's, when that month's
// reports are due.
export const COUNTED_MONTH = `COALESCE(${FOUND_MONTH}, strftime('%Y-%m', day, 'start of month', '-1 month'))`
