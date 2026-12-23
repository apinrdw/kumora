// The Now card's Stockbit line: when the sign-in expires, or that the owner
// must sign in again.
import { Effect, Option } from "effect"

import type { BrokerCodesProgress } from "../worker/broker-codes/run-queue.ts"
import {
  stockbitSignedOut,
  type StockbitSignIn,
} from "../worker/stockbit-renewal.ts"
import { causeLabels } from "./broker-codes-view.ts"
import type { Tone } from "./states.ts"

export const wibDayAndClock = (epochMs: number) =>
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
  readonly signIn: Option.Option<StockbitSignIn>
  readonly progress: Option.Option<BrokerCodesProgress>
}): Effect.fn.Return<
  { readonly tone: Tone; readonly text: string } | undefined
> {
  const expiresAt = Option.getOrUndefined(stored.signIn)?.expiresAt
  const expiry =
    expiresAt === undefined ? undefined : yield* wibDayAndClock(expiresAt)
  if (stockbitSignedOut(stored))
    return {
      tone: "action",
      text:
        expiry === undefined
          ? causeLabels["signed-out"]
          : `${causeLabels["signed-out"]} Its token expires ${expiry} WIB.`,
    }
  if (expiry === undefined) return undefined
  return {
    tone: "ok",
    text: `Signed in until ${expiry} WIB, renewed after the close`,
  }
})
