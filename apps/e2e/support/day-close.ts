// Seeds the Test stage's Day close (the DayCloseDb local D1) as trading-day
// seals would leave it, for Market Summary, which only reads it. Each part
// of the page reads its figures from these rows.
import { replaceTables } from "./local-d1"

/** One traded code's Day close; value in rupiah and volume in lots. */
export interface SeededClose {
  readonly code: string
  readonly last: number
  /** The exchange's previous close; none leaves the code out of Breadth. */
  readonly previousClose?: number
  readonly value?: number
  readonly volume?: number
  readonly frequency?: number
  /** The regular board's value; `value` by default. */
  readonly regularValue?: number
}

/** One sealed day: its IHSG close and its codes' rows. */
export interface SeededDayClose {
  readonly day: string
  readonly ihsgClose?: number
  readonly closes: ReadonlyArray<SeededClose>
}

/** Replaces every Day close with `days`; none empties it. */
export function seedDayClose(days: ReadonlyArray<SeededDayClose>) {
  replaceTables("DayCloseDb", ["day_close", "sealed_days"], (db) => {
    const row = db.prepare(
      "INSERT INTO day_close (day, code, last, previous_close, open, high, " +
        "low, value, volume, frequency, regular_value) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    )
    const sealed = db.prepare(
      "INSERT INTO sealed_days (day, ihsg_close) VALUES (?, ?)"
    )
    for (const { day, ihsgClose, closes } of days) {
      for (const {
        code,
        last,
        previousClose,
        value = 1e9,
        volume = 1_000,
        frequency = 100,
        regularValue = value,
      } of closes)
        row.run(
          day,
          code,
          last,
          previousClose ?? null,
          previousClose ?? last,
          Math.max(last, previousClose ?? last),
          Math.min(last, previousClose ?? last),
          value,
          volume,
          frequency,
          regularValue
        )
      sealed.run(day, ihsgClose ?? null)
    }
  })
}
