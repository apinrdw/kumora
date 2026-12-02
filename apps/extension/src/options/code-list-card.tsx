import { Button } from "@ui-sdk/react/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Option } from "effect"

import type { RelayOutcome } from "../worker/code-list.ts"
import {
  isCodeListRelayChange,
  isHeldCodeListChange,
  loadCodeListRelay,
  loadHeldCodeList,
  saveCodeListRelay,
} from "../worker/settings.ts"
import { optionsRuntime } from "./runtime.ts"
import { useStored } from "./use-stored.ts"

const relayLabels: Record<"asked" | RelayOutcome, string> = {
  asked: "Relaying…",
  fetched: "Fetched from Ajaib and sent to the connected targets.",
  resent:
    "Ajaib didn't answer, so today's held list was sent again to the connected targets.",
  missed:
    "Ajaib didn't answer and no list of today is held. Open the Ajaib tab, sign in, and try again; the service worker console says why.",
  busy: "A fetch is already under way. Try again in a moment.",
}

// The relay's held code list and a button that sends it up now: fetched
// fresh from the Ajaib tab, or today's held list again when Ajaib misses.
export function CodeListRelayCard() {
  const held = Option.getOrUndefined(
    useStored(loadHeldCodeList, isHeldCodeListChange, Option.none())
  )
  const relay = Option.getOrUndefined(
    useStored(loadCodeListRelay, isCodeListRelayChange, Option.none())
  )?.state

  const relayNow = () =>
    void optionsRuntime.runPromise(
      saveCodeListRelay({ state: "asked", at: Date.now() })
    )

  return (
    <Card>
      <CardHeader>
        <CardTitle>Code list</CardTitle>
        <CardDescription>
          Fetched from the Ajaib tab once a day and sent to every target. Relay
          it by hand when Market Live Waves' search has no codes.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p>
          Held:{" "}
          <output aria-label="Held code list">
            {held === undefined
              ? "None"
              : `${held.date}, ${held.count.toLocaleString("en")} codes`}
          </output>
        </p>
        <div className="flex flex-wrap items-center gap-4">
          <Button
            disabled={relay === "asked"}
            focusableWhenDisabled
            onClick={relayNow}
          >
            Relay the code list now
          </Button>
          <p role="status">{relay === undefined ? "" : relayLabels[relay]}</p>
        </div>
      </CardContent>
    </Card>
  )
}
