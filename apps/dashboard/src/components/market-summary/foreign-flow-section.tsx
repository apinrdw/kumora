import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"

import { NONE, SIGN_INK, plain, rupiahShort } from "@/lib/format"
import type { CodeForeignNet, ForeignFlow, Part } from "@/lib/market-summary"

import { CodeLink } from "./code-link"
import { LeadFigure } from "./lead-figure"
import { LIST, TEN_ROWS } from "./list-styles"
import { Net, NetWord } from "./net"
import { ProportionBar } from "./proportion-bar"
import { HeldPlace, WAITING } from "./summary-section"

// One side of the mirror: its codes at the outer edge, and bars that grow
// from the centre line, on `most`'s scale.
function Side({
  side,
  rows,
  most,
}: {
  side: "sells" | "buys"
  rows: ReadonlyArray<CodeForeignNet>
  most: number
}) {
  const sells = side === "sells"
  const label = `Largest net ${side}`
  return (
    <div className="min-w-0">
      <h3
        className={cn(
          "bg-surface sticky top-0 z-[1] pb-1 text-[12px] text-muted-foreground",
          !sells && "text-right"
        )}
      >
        {label}
      </h3>
      {rows.length === 0 ? (
        <p className={cn("py-1.5 text-[13px]", !sells && "text-right")}>
          None on this day
        </p>
      ) : (
        <ol aria-label={label}>
          {rows.map(({ code, net }) => (
            <li
              key={code}
              className={cn(
                "flex h-[30px] items-center gap-2 text-[13px]",
                !sells && "flex-row-reverse"
              )}
            >
              <span className={cn("w-11 shrink-0", !sells && "text-right")}>
                <CodeLink code={code} />
              </span>
              <span
                className={cn(
                  "num w-[4.75rem] shrink-0",
                  !sells && "text-right"
                )}
              >
                <Net value={net} />
              </span>
              <span
                aria-hidden
                className={cn("flex flex-1", sells && "justify-end")}
              >
                <span
                  className={cn(
                    "h-3 rounded-xs",
                    SIGN_INK[sells ? "negative" : "positive"].bg
                  )}
                  style={{ width: `${(Math.abs(net) / most) * 100}%` }}
                />
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function Flow({ buy, sell, netBuys, netSells }: ForeignFlow) {
  const most = Math.max(
    ...[...netBuys.slice(0, 1), ...netSells.slice(0, 1)].map(({ net }) =>
      Math.abs(net)
    )
  )
  return (
    <>
      <div className="flex shrink-0 flex-col gap-1.5">
        <dl className="flex justify-between gap-3 text-[13px]">
          {(
            [
              ["Buy", buy, SIGN_INK.positive.text],
              ["Sell", sell, SIGN_INK.negative.text],
            ] as const
          ).map(([name, value, tone]) => (
            <div key={name} className="flex gap-1.5">
              <dt className="text-secondary-text">{name}</dt>
              <dd className={cn("num font-[650]", tone)}>
                {Effect.runSync(rupiahShort(value))}
              </dd>
            </div>
          ))}
        </dl>
        <ProportionBar
          parts={[
            [buy, SIGN_INK.positive.bg],
            [sell, SIGN_INK.negative.bg],
          ]}
        />
      </div>
      <div
        className={cn(
          LIST,
          TEN_ROWS,
          "grid grid-cols-2 items-start gap-x-[3px] overflow-x-hidden"
        )}
      >
        <Side side="sells" rows={netSells} most={most} />
        <Side side="buys" rows={netBuys} most={most} />
      </div>
    </>
  )
}

/**
 * Foreign flow: foreign investors' net value on the day, the Foreign share,
 * their buy against their sell, and the codes with the largest foreign net
 * sells and net buys, mirrored round a centre line.
 */
export function ForeignFlowSection({ part }: { part: Part<ForeignFlow> }) {
  const flow = part.state === "ready" ? part.value : undefined
  return (
    <section
      aria-labelledby="summary-foreign-flow"
      className="flex h-full min-h-0 min-w-0 flex-col gap-3"
    >
      <LeadFigure
        id="summary-foreign-flow"
        title="Foreign flow"
        note="Regular board and auctions"
        figure={
          flow === undefined ? (
            <span className="text-muted-foreground">{NONE}</span>
          ) : (
            <>
              <Net value={flow.net} />
              <NetWord value={flow.net} />
            </>
          )
        }
      >
        {flow?.share !== undefined &&
          `${Effect.runSync(plain(flow.share * 100))}% of the day's trading was foreign`}
        {flow === undefined && "Foreign net"}
      </LeadFigure>
      {part.state === "ready" ? (
        <Flow {...part.value} />
      ) : (
        <HeldPlace className="min-h-64 flex-1">{WAITING[part.state]}</HeldPlace>
      )}
    </section>
  )
}
