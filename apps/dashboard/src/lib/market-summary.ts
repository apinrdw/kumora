// Market Summary (spec apinrdw/kumora#1045): the latest sealed trading day,
// summed up part by part. Each part is one pure function of the day's Day
// close (and, for the parts that read them, its broker totals).
import type { StockCode } from "@workspace/relay"

/**
 * One traded stock code's Day close. Value is in rupiah and volume in lots,
 * over every board; `regularValue` is the regular board's value alone. The
 * previous close is the exchange's, absent when no frame carried it.
 */
export interface DayClose {
  readonly code: StockCode
  readonly last: number
  readonly previousClose?: number
  readonly open: number
  readonly high: number
  readonly low: number
  readonly value: number
  readonly volume: number
  readonly frequency: number
  readonly regularValue: number
}
