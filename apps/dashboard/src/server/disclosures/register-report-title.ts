// What IDX titles a register report's disclosure, a correction's title with
// ` (KOREKSI)` after it. The report's own heading starts with it too.
import { Effect } from "effect"

export const REGISTER_REPORT_TITLE = "Laporan Bulanan Registrasi Pemegang Efek"

// Whether `title` is a register report's: IS_REGISTER_REPORT
// (disclosure-index.ts) says it in SQL.
export const isRegisterReportTitle = (title: string) =>
  Effect.succeed(title.startsWith(REGISTER_REPORT_TITLE))
