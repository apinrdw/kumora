import { Button } from "@ui-sdk/react/button"
import {
  Progress,
  ProgressIndicator,
  ProgressTrack,
} from "@ui-sdk/react/progress"
import type { Feed } from "@workspace/relay"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Effect, Option } from "effect"
import { useEffect, useState } from "react"

import type { BrokerCodesProgress } from "../worker/broker-codes/run-queue.ts"
import {
  brokerCodesPausedChange,
  historyStore,
  isAjaibLockChange,
  isBrokerCodesProgressChange,
  isBrokerCodesRunChange,
  isHistoryChange,
  isThrottledChange,
  loadAjaibLock,
  loadBrokerCodesPaused,
  loadBrokerCodesProgress,
  loadBrokerCodesRun,
  loadThrottled,
  saveBrokerCodesPaused,
  saveBrokerCodesRun,
} from "../worker/settings.ts"
import {
  causesView,
  historyView,
  walkProgress,
  walkView,
} from "./broker-codes-view.ts"
import { RecentDays } from "./recent-days.tsx"
import { optionsRuntime } from "./runtime.ts"
import { useStored, type StorageChange } from "./use-stored.ts"

const isPausedChange: StorageChange = (changes, area) =>
  Effect.map(brokerCodesPausedChange(changes, area), Option.isSome)

const loadAsked = Effect.map(loadBrokerCodesRun, (run) =>
  Option.contains(run, "asked")
)

// Now, moved on when the soonest stored end after it passes, so a throttle
// shows until it ends. The wait is timed from the clock, not from `now`,
// which stands still between ends; `stored` keeps its identity until
// storage changes.
function useNowUntil(stored: Readonly<Record<string, number | undefined>>) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const soonest = Math.min(
      ...Object.values(stored).filter(
        (end): end is number => end !== undefined && end > now
      )
    )
    if (!Number.isFinite(soonest)) return
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, soonest - Date.now())
    )
    return () => clearTimeout(timer)
  }, [stored, now])
  return now
}

// The walk's details that say something, each with its label.
const walkDetails = (walk: Effect.Success<ReturnType<typeof walkView>>) =>
  (
    [
      ["Broker codes phase", walk.phase],
      ["Broker codes trades", walk.trades],
      ["Broker codes stock codes", walk.codes],
      ["Broker codes pace", walk.pace],
      ["Broker codes time left", walk.left],
    ] as const
  ).filter(([, text]) => text !== "")

type Walking = Extract<BrokerCodesProgress, { state: "walking" }>

// How far the walk is, once its total is known.
function WalkBar({ walking }: { walking: Walking }) {
  const bar = Option.getOrUndefined(Effect.runSync(walkProgress(walking)))
  if (bar === undefined) return null
  return (
    <Progress
      aria-label="Walk progress"
      value={bar.done}
      max={bar.of}
      getValueLabel={() => bar.text}
    >
      <ProgressTrack>
        <ProgressIndicator />
      </ProgressTrack>
    </Progress>
  )
}

function WalkName({ children }: { children: string }) {
  return (
    <p>
      Walking: <output aria-label="Broker codes walk">{children}</output>
    </p>
  )
}

function Walk({ walking }: { walking: Walking }) {
  const walk = Effect.runSync(walkView(walking))
  const details = walkDetails(walk)
  return (
    <div className="grid gap-2">
      <WalkName>{walk.walk}</WalkName>
      {details.length > 0 && (
        <p>
          {details.map(([label, text], at) => (
            <span key={label}>
              {at > 0 && ", "}
              <output aria-label={label}>{text}</output>
            </span>
          ))}
        </p>
      )}
      <WalkBar walking={walking} />
    </div>
  )
}

function WalkLine({
  progress,
}: {
  progress: Option.Option<BrokerCodesProgress>
}) {
  const stored = Option.getOrUndefined(progress)
  if (stored?.state === "walking") return <Walk walking={stored} />
  return (
    <WalkName>
      {stored?.state === "catching-up"
        ? "The extra target's catch-up"
        : "Nothing"}
    </WalkName>
  )
}

function PauseCauses({
  progress,
  paused,
}: {
  progress: Option.Option<BrokerCodesProgress>
  paused: boolean
}) {
  const lock = useStored(loadAjaibLock, isAjaibLockChange, Option.none())
  const stored = useStored(loadThrottled, isThrottledChange, {})
  const now = useNowUntil(stored)
  const throttled = Object.entries(stored).filter(
    (entry): entry is [Feed, number] => entry[1] !== undefined && entry[1] > now
  )
  const causes = Effect.runSync(
    causesView({ progress, paused, lock, throttled })
  )
  return (
    <ul aria-label="Broker codes pause causes" className="grid gap-1">
      {causes.map((cause) => (
        <li key={cause}>{cause}</li>
      ))}
    </ul>
  )
}

function HistoryLine({
  progress,
}: {
  progress: Option.Option<BrokerCodesProgress>
}) {
  const history = useStored(historyStore.load, isHistoryChange, Option.none())
  return (
    <p>
      History walk:{" "}
      <output aria-label="History walk">
        {Effect.runSync(historyView(history, progress))}
      </output>
    </p>
  )
}

function Controls({ paused }: { paused: boolean }) {
  const asked = useStored(loadAsked, isBrokerCodesRunChange, false)
  const runNow = () =>
    void optionsRuntime.runPromise(saveBrokerCodesRun("asked"))
  const switchPause = () =>
    void optionsRuntime.runPromise(saveBrokerCodesPaused(!paused))
  return (
    <div className="flex items-center gap-4">
      <Button
        data-variant="solid"
        disabled={paused || asked}
        focusableWhenDisabled
        onClick={runNow}
      >
        Run now
      </Button>
      <Button onClick={switchPause}>{paused ? "Resume" : "Pause"}</Button>
    </div>
  )
}

// The worker's broker codes walks: what runs now and why it waits, the
// last 10 days, the History walk, Run now and Pause/Resume.
export function BrokerCodesCard() {
  const progress = useStored(
    loadBrokerCodesProgress,
    isBrokerCodesProgressChange,
    Option.none()
  )
  const paused = useStored(loadBrokerCodesPaused, isPausedChange, false)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Broker codes</CardTitle>
        <CardDescription>
          Each trading day's buyer and seller codes, walked after the close from
          the broker tabs and sent to Production.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <WalkLine progress={progress} />
        <PauseCauses progress={progress} paused={paused} />
        <Controls paused={paused} />
        <RecentDays progress={progress} />
        <HistoryLine progress={progress} />
      </CardContent>
    </Card>
  )
}
