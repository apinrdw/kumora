import type { ReactNode } from "react"

import { KMeter } from "@/components/k/meter"

/**
 * A signed figure beside its bar, which runs from a centre line at zero on a
 * scale of `most` either way. No bar for an absent figure.
 */
export function DivergingBar({
  label,
  value,
  most,
  format,
  children,
}: {
  label: string
  value: number | undefined
  most: number
  format: (value: number) => string
  children: ReactNode
}) {
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-12 flex-1">
        {value !== undefined && (
          <KMeter
            label={label}
            shape="diverging"
            // A scale of zero has no width to draw on.
            min={-(most || 1)}
            max={most || 1}
            value={value}
            format={format}
          />
        )}
      </div>
      <span className="min-w-18 shrink-0">{children}</span>
    </div>
  )
}
