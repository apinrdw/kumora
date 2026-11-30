import {
  IconAlertTriangle,
  IconCircle,
  IconCircleCheck,
  IconClock,
} from "@tabler/icons-react"
import { Button } from "@ui-sdk/react/button"
import type { ReactNode } from "react"

import type { Tone } from "./states.ts"

const tones = {
  ok: { Icon: IconCircleCheck, className: "text-emerald-400" },
  quiet: { Icon: IconCircle, className: "text-muted-foreground" },
  warning: { Icon: IconClock, className: "text-amber-400" },
  action: { Icon: IconAlertTriangle, className: "text-destructive" },
} as const satisfies Record<Tone, unknown>

// A name and its state, told apart by icon and color, and the way to fix it.
export function StateLine({
  name,
  label,
  tone,
  fix,
  children,
}: {
  name: string
  label: string
  tone: Tone
  fix?: ReactNode
  children: ReactNode
}) {
  const { Icon, className } = tones[tone]
  return (
    <div
      data-tone={tone}
      className="grid items-start gap-x-4 gap-y-1 sm:grid-cols-[9rem_1fr_auto]"
    >
      <span className="text-muted-foreground">{name}</span>
      <span className="flex min-w-0 items-start gap-2">
        <Icon
          aria-hidden="true"
          className={`mt-0.5 size-4 shrink-0 ${className}`}
        />
        <output aria-label={label} className="min-w-0">
          {children}
        </output>
      </span>
      {fix}
    </div>
  )
}

// Moves focus to the field that fixes a state, by its id.
export function FixLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Button
      render={<a href={`#${to}`}>{children}</a>}
      className="h-auto justify-self-start border-0 bg-transparent p-0 underline underline-offset-4"
    />
  )
}
