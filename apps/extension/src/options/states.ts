import type { SignIn } from "../worker/ajaib-session.ts"
import type { TargetName, TargetState } from "../worker/settings.ts"

// How much a state asks of the owner: something to do, something to watch,
// nothing yet, or all well.
export type Tone = "ok" | "quiet" | "warning" | "action"

export const targetLabels: Record<TargetName, string> = {
  production: "Production",
  extra: "Extra target",
}

export const stateLabels: Record<TargetState, string> = {
  off: "Off: no ingest token",
  connecting: "Connecting",
  connected: "Connected",
  retrying: "Unreachable, retrying",
  "rejected-token": "Ingest token rejected. Fix it and save.",
  "reload-extension":
    "The dashboard no longer accepts this extension. Rebuild and reload it.",
}

// Off asks for a token on Production alone: the extra target is optional.
export const stateTones: Record<TargetName, Record<TargetState, Tone>> = {
  production: {
    off: "action",
    connecting: "quiet",
    connected: "ok",
    retrying: "warning",
    "rejected-token": "action",
    "reload-extension": "action",
  },
  extra: {
    off: "quiet",
    connecting: "quiet",
    connected: "ok",
    retrying: "warning",
    "rejected-token": "action",
    "reload-extension": "action",
  },
}

// The states a new ingest token fixes.
export const tokenFixes: ReadonlySet<TargetState> = new Set([
  "off",
  "rejected-token",
])

export const signInLabels: Record<SignIn["state"], string> = {
  none: "No PIN entered: Ajaib's frames go without an account id until the tab shows one.",
  waiting: "PIN saved; it is tried once when an Ajaib tab is open.",
  "signing-in": "Signing in…",
  "signed-in": "Signed in.",
  "wrong-pin":
    "Ajaib refused the PIN. It is not tried again; enter it again to retry.",
  "needs-2fa":
    "Ajaib asks for a second factor. Sign in in the Ajaib tab instead.",
  failed:
    "The PIN check failed. It is not tried again; enter it again to retry.",
}

export const signInTones: Record<SignIn["state"], Tone> = {
  none: "quiet",
  waiting: "quiet",
  "signing-in": "quiet",
  "signed-in": "ok",
  "wrong-pin": "action",
  "needs-2fa": "action",
  failed: "action",
}

// The states a new PIN entry fixes.
export const pinFixes: ReadonlySet<SignIn["state"]> = new Set([
  "wrong-pin",
  "failed",
])

// The fields the Fix links move focus to.
export const fieldIds = {
  production: "production-ingest-token",
  extra: "extra-target-ingest-token",
  pin: "ajaib-pin",
} as const
