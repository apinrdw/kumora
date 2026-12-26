import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { plain } from "@/lib/format"
import type { BreadthCounts, Part } from "@/lib/market-summary"
import { BREADTH_GROUPS } from "@/lib/market-strip"

import { BREADTH_FILLS, ProportionBar } from "./proportion-bar"
import { HeldPlace, WAITING } from "./summary-section"

/**
 * How many codes finished Up, Unchanged and Down on the day, over a bar of
 * their proportions.
 */
export function BreadthSection({ part }: { part: Part<BreadthCounts> }) {
  return (
    <section
      aria-labelledby="summary-breadth"
      className="flex shrink-0 flex-col gap-1.5"
    >
      <h2 id="summary-breadth" className="sr-only">
        Breadth
      </h2>
      {part.state === "ready" ? (
        <>
          <dl className="flex justify-between gap-3 text-[13px]">
            {BREADTH_FILLS.map(([group]) => (
              <div key={group} className="flex gap-1.5">
                <dt className="text-secondary-text">
                  {BREADTH_GROUPS[group].name}
                </dt>
                <dd
                  className={cn("num font-[650]", BREADTH_GROUPS[group].tone)}
                >
                  {Effect.runSync(plain(part.value[group]))}
                </dd>
              </div>
            ))}
          </dl>
          <ProportionBar
            parts={BREADTH_FILLS.map(
              ([group, fill]) => [part.value[group], fill] as const
            )}
          />
        </>
      ) : (
        <HeldPlace className="h-10">{WAITING[part.state]}</HeldPlace>
      )}
    </section>
  )
}
