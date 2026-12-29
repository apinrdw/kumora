import { SHARES_PER_LOT, type WibDate } from "@workspace/relay"
import { Effect } from "effect"

export const MINUS = "−"

// What a figure with no reading shows.
export const NONE = "—"

// en-US separators with K/M/B suffixes, replacing id-ID (issue #137).
const nfInt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 })
const nf1 = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})
const nf2 = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const nfUpTo1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 })
const nfUpTo2 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 })
const timeWib = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Jakarta",
  hourCycle: "h23",
})
const secondsWib = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZone: "Asia/Jakarta",
  hourCycle: "h23",
})
const dateTimeWib = new Intl.DateTimeFormat("en-US", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Jakarta",
  hourCycle: "h23",
})

const datedTimeWib = new Intl.DateTimeFormat("en-US", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Jakarta",
  hourCycle: "h23",
})

// A WIB date names its own calendar day: read it at UTC midnight.
const dayOfDate = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
})

export type Direction = "up" | "down" | "flat"

export const direction = (n: number) =>
  Effect.sync((): Direction => (n > 0 ? "up" : n < 0 ? "down" : "flat"))

// The colours of a figure's sign, one class for each way it is drawn: a
// positive one's, such as a net buyer's or a rising candle's change, and a
// negative one's, such as a net seller's or a falling candle's.
export const SIGN_INK = {
  positive: {
    text: "text-up",
    bg: "bg-up",
    fill: "fill-up",
    stroke: "stroke-up",
  },
  negative: {
    text: "text-down",
    bg: "bg-down",
    fill: "fill-down",
    stroke: "stroke-down",
  },
} as const satisfies Record<
  "positive" | "negative",
  Record<"text" | "bg" | "fill" | "stroke", string>
>

const TONE_CLASSES: Record<Direction, string> = {
  up: SIGN_INK.positive.text,
  down: SIGN_INK.negative.text,
  flat: "",
}

// A figure's colour class: up or down, none when it is flat or absent.
export const toneClass = (n: number | undefined) =>
  Effect.map(direction(n ?? 0), (towards) => TONE_CLASSES[towards])

export const sign = (n: number) =>
  Effect.sync(() => (n > 0 ? "+" : n < 0 ? MINUS : ""))

/** Rp9,275 */
export const idr = (n: number) =>
  Effect.sync(() => "Rp" + nfInt.format(Math.abs(n)))

/** 9,275 or 7,243.18 */
export const plain = (n: number, digits: 0 | 1 | 2 = 0) =>
  Effect.sync(() => (digits === 2 ? nf2 : digits === 1 ? nf1 : nfInt).format(n))

/** +1.35% */
export const pct = (n: number) =>
  n === 0
    ? Effect.succeed("0.00%")
    : Effect.map(sign(n), (s) => s + nf2.format(Math.abs(n)) + "%")

// Decision: a change shows ▲/▼ and no sign; a balance keeps its +/− sign
// (apps/dashboard/docs/adr/0168-only-a-change-gets-a-triangle-a-balance-keeps-its-sign.md)
export const CHANGE_GLYPH: Record<Direction, string> = {
  up: "▲",
  down: "▼",
  flat: "",
}

export const CHANGE_TONE: Record<Direction, string> = {
  up: "text-up",
  down: "text-down",
  flat: "text-muted-foreground",
}

// A change's or a balance's colour class: zero is muted, never up.
export const directionTone = (n: number) =>
  Effect.map(direction(n), (towards) => CHANGE_TONE[towards])

/** 1.35 → `1.35%`, the size of a % change without its direction. */
export const changePercent = (n: number) =>
  Effect.map(plain(Math.abs(n), 2), (text) => `${text}%`)

/** ▲ 1.35%, ▼ 1.35%, 0.00%: a change's text, its size after its triangle. */
export const changeText = Effect.fnUntraced(function* (
  n: number,
  size: (n: number) => Effect.Effect<string> = changePercent
) {
  const glyph = CHANGE_GLYPH[yield* direction(n)]
  const text = yield* size(n)
  return glyph === "" ? text : `${glyph} ${text}`
})

/** A price: 9,275 for a stock, 7,243.18 for an index, whose prices are fractional. */
export const price = (n: number) => plain(n, Number.isInteger(n) ? 0 : 2)

/** +90, −1.5 */
export const signed = Effect.fnUntraced(function* (
  n: number,
  digits: 0 | 1 | 2 = 0
) {
  return (yield* sign(n)) + (yield* plain(Math.abs(n), digits))
})

/** Unsigned magnitude with a K, M or B suffix: 1.23 B, 12.4 M, 950. B is the largest. */
export const compact = (n: number) =>
  Effect.sync(() => {
    const a = Math.abs(n)
    if (a >= 1e9) return nfUpTo2.format(a / 1e9) + " B"
    if (a >= 1e6) return nfUpTo2.format(a / 1e6) + " M"
    if (a >= 1e3) return nfUpTo2.format(a / 1e3) + " K"
    return nfInt.format(a)
  })

/** −Rp1.23 B */
export const compactIdr = Effect.fnUntraced(function* (n: number) {
  return (yield* sign(n)) + "Rp" + (yield* compact(n))
})

/** An amount, not a change, so unsigned: Rp1.23 B */
export const rupiah = (n: number) =>
  Effect.map(compact(n), (figure) => `Rp${figure}`)

/**
 * An unsigned amount to three figures or its whole units, for a column too
 * narrow for `rupiah`: Rp2,426 B, Rp52.9 M, Rp1.26 B.
 */
export const rupiahShort = (n: number) =>
  Effect.sync(() => {
    const a = Math.abs(n)
    const [unit, suffix] =
      a >= 1e9
        ? [1e9, " B"]
        : a >= 1e6
          ? [1e6, " M"]
          : a >= 1e3
            ? [1e3, " K"]
            : [1, ""]
    const size = a / unit
    const figure = size >= 100 ? nfInt : size >= 10 ? nfUpTo1 : nfUpTo2
    return `Rp${figure.format(size)}${suffix}`
  })

/** 1,250 or 0.25: a lot is SHARES_PER_LOT shares, so an odd lot needs its hundredths */
export const lots = (n: number) => Effect.sync(() => nfUpTo2.format(n))

/** A share count in lots: 1,250,025 shares → 12,500.25 */
export const lotsOfShares = (n: number) => lots(n / SHARES_PER_LOT)

/** 12.4 M shares */
export const shares = (n: number) =>
  Effect.map(compact(n), (figure) => figure + " shares")

const nfTight = new Intl.NumberFormat("en-US", { notation: "compact" })

/** Lots to two or three figures, for a place too narrow for `lots`: 625K, 9.9K, 1.2M */
export const lotsTight = (n: number) => Effect.sync(() => nfTight.format(n))

/** An instant's WIB clock time, 24-hour: 14:45 */
export const wibClock = (epochMillis: number) =>
  Effect.sync(() => timeWib.format(epochMillis))

/** 14:45 WIB */
export const asOf = (iso: string) =>
  Effect.sync(() => timeWib.format(new Date(iso)) + " WIB")

/** A tape row's time in WIB, to the second: 09:00:07 */
export const tapeTime = (epochMillis: number) =>
  Effect.sync(() => secondsWib.format(new Date(epochMillis)))

/** A feed lag in ms, to the second under a minute and to the minute above: 6s, 17m */
export const feedLag = (ms: number) =>
  Effect.sync(() => {
    const seconds = Math.round(ms / 1000)
    return seconds < 60 ? `${seconds}s` : `${Math.round(ms / 60_000)}m`
  })

/** Oct 24, 14:45 WIB */
export const dateTime = (iso: string) =>
  Effect.sync(() => dateTimeWib.format(new Date(iso)) + " WIB")

/** An instant of any year: Oct 24, 2025, 14:45 WIB */
export const datedTime = (iso: string) =>
  Effect.sync(() => datedTimeWib.format(new Date(iso)) + " WIB")

/** A `YYYY-MM-DD` trading day: Fri, Nov 6 */
export const dayLabel = (date: WibDate) =>
  Effect.sync(() => dayOfDate.format(new Date(`${date}T00:00:00Z`)))

/** A `YYYY-MM-DD` day without its weekday: Nov 6 */
export const shortDay = (date: WibDate) =>
  Effect.map(dayLabel(date), (label) => label.slice(label.indexOf(" ") + 1))

/** A span of time, to the second: 34 s, 1 min 12 s */
export const duration = (ms: number) =>
  Effect.sync(() => {
    const seconds = Math.round(ms / 1000)
    const minutes = Math.floor(seconds / 60)
    return minutes === 0
      ? `${seconds} s`
      : `${minutes} min ${seconds - minutes * 60} s`
  })

const AND = new Intl.ListFormat("en", { type: "conjunction" })

/** "A, B, and C" */
export const listed = (items: ReadonlyArray<string>) =>
  Effect.sync(() => AND.format(items))

/** 1 report, 147 reports */
export const count = (n: number, one: string, many: string) =>
  Effect.sync(() => `${n} ${n === 1 ? one : many}`)

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const

/** A size in decimal units: 920 B, 56.9 MB */
export const byteSize = (n: number) =>
  Effect.sync(() => {
    const power = Math.min(
      n < 1000 ? 0 : Math.floor(Math.log10(n) / 3),
      BYTE_UNITS.length - 1
    )
    return `${nfUpTo1.format(n / 1000 ** power)} ${BYTE_UNITS[power]}`
  })

/** Orca's tape style, whole billions: +Rp318 B */
export const billionShort = Effect.fnUntraced(function* (n: number) {
  return `${yield* sign(n)}Rp${yield* plain(Math.abs(n) / 1e9)} B`
})
