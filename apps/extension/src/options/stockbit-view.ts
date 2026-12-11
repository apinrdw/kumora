// The Now card's Stockbit line: when the sign-in expires, or that the owner
// must sign in again.
import { Effect, Option } from "effect"

import type { BrokerCodesProgress } from "../worker/broker-codes/run-queue.ts"
import type { StockbitSession } from "../worker/stockbit-renewal.ts"
import { causeLabels } from "./broker-codes-view.ts"
import type { Tone } from "./states.ts"

const wibDayAndClock = (epochMs: number) =>
  Effect.sync(() => {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Jakarta",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(epochMs))
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((each) => each.type === type)?.value ?? ""
    return `${part("day")} ${part("month")} ${part("hour")}:${part("minute")}`
  })

export const stockbitLine = Effect.fnUntraced(function* (stored: {
  readonly session: Option.Option<StockbitSession>
  readonly progress: Option.Option<BrokerCodesProgress>
}): Effect.fn.Return<
  { readonly tone: Tone; readonly text: string } | undefined
> {
  const waiting = Option.exists(
    stored.progress,
    (progress) => progress.state === "paused" && progress.cause === "signed-out"
  )
  const session = Option.getOrUndefined(stored.session)
  if (waiting || session?.signedOut === true)
    return { tone: "action", text: causeLabels["signed-out"] }
  if (session?.expiresAt === undefined) return undefined
  return {
    tone: "ok",
    text: `Signed in until ${yield* wibDayAndClock(session.expiresAt)} WIB, renewed after the close`,
  }
})
