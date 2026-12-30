import { cn } from "@workspace/ui/lib/utils"

import type { BreadthGroup } from "@/lib/breadth-group"

/** Breadth's groups as a proportion bar lays them out, each in its colour. */
export const BREADTH_FILLS = [
  ["up", "bg-up"],
  ["unchanged", "bg-neutral/60"],
  ["down", "bg-down"],
] as const satisfies ReadonlyArray<readonly [BreadthGroup, string]>

/**
 * A whole split into its parts, each as wide as its share. The figures stand
 * beside it, so it is hidden from screen readers.
 */
export function ProportionBar({
  parts,
  className,
}: {
  parts: ReadonlyArray<readonly [size: number, fill: string]>
  className?: string
}) {
  return (
    <div aria-hidden className={cn("flex h-3 gap-0.5", className)}>
      {parts
        .filter(([size]) => size > 0)
        .map(([size, fill]) => (
          <div
            key={fill}
            className={cn("rounded-xs", fill)}
            style={{ flex: `${size} 1 0` }}
          />
        ))}
    </div>
  )
}
