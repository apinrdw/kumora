import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Effect, Option } from "effect"

import { lockReasons } from "../worker/ajaib-lock.ts"
import {
  isAjaibLockChange,
  isBrokerCodesProgressChange,
  isSignInChange,
  isStockbitSessionChange,
  isTargetStatesChange,
  loadAjaibLock,
  loadBrokerCodesProgress,
  loadSignIn,
  loadStockbitSession,
  loadTargetStates,
  type TargetName,
} from "../worker/settings.ts"
import { AjaibSignIn } from "./ajaib-sign-in.tsx"
import { FixLink, StateLine } from "./state-line.tsx"
import { stockbitLine } from "./stockbit-view.ts"
import {
  fieldIds,
  pinFixes,
  signInLabels,
  signInTones,
  stateLabels,
  stateTones,
  targetLabels,
  tokenFixes,
} from "./states.ts"
import { useStored } from "./use-stored.ts"

function TargetLine({ name }: { name: TargetName }) {
  const states = useStored(
    loadTargetStates,
    isTargetStatesChange,
    Option.none()
  )
  const state = Option.getOrUndefined(states)?.[name]
  const tone = state === undefined ? "quiet" : stateTones[name][state]
  return (
    <StateLine
      name={targetLabels[name]}
      label={`${targetLabels[name]} state`}
      tone={tone}
      fix={
        tone === "action" &&
        state !== undefined &&
        tokenFixes.has(state) && (
          <FixLink to={fieldIds[name]}>
            {name === "production"
              ? "Fix Production token"
              : "Fix extra target token"}
          </FixLink>
        )
      }
    >
      {state === undefined ? "Unknown" : stateLabels[state]}
    </StateLine>
  )
}

const pinFix = <FixLink to={fieldIds.pin}>Enter the PIN</FixLink>

function AjaibLines() {
  const { state } = useStored(loadSignIn, isSignInChange, { state: "none" })
  const lock = Option.getOrUndefined(
    useStored(loadAjaibLock, isAjaibLockChange, Option.none())
  )
  return (
    <>
      <StateLine
        name="Ajaib sign-in"
        label="Ajaib sign-in state"
        tone={signInTones[state]}
        fix={pinFixes.has(state) && pinFix}
      >
        {signInLabels[state]}
      </StateLine>
      {lock?.state === "locked" && (
        <StateLine
          name="Ajaib tab"
          label="Ajaib tab lock"
          tone="action"
          fix={lock.reason !== "not-typed" && !pinFixes.has(state) && pinFix}
        >
          {`Ajaib locked: ${lockReasons[lock.reason].fix}`}
        </StateLine>
      )}
    </>
  )
}

function StockbitLine() {
  const progress = useStored(
    loadBrokerCodesProgress,
    isBrokerCodesProgressChange,
    Option.none()
  )
  const session = useStored(
    loadStockbitSession,
    isStockbitSessionChange,
    Option.none()
  )
  const line = Effect.runSync(stockbitLine({ session, progress }))
  if (line === undefined) return null
  return (
    <StateLine name="Stockbit tab" label="Stockbit tab state" tone={line.tone}>
      {line.text}
    </StateLine>
  )
}

// What the relay does now and what it waits on the owner for, first on the
// page, with the PIN the owner enters after each Chrome start.
export function NowCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Now</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <TargetLine name="production" />
        <TargetLine name="extra" />
        <AjaibLines />
        <StockbitLine />
        <AjaibSignIn />
      </CardContent>
    </Card>
  )
}
