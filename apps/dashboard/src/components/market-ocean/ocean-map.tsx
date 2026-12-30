import type { SectorName, StockCode } from "@workspace/relay"
import { useCallback, useRef, useState, type ReactNode } from "react"

import { KEmptyState } from "@/components/k/empty-state"
import {
  BubbleCanvas,
  type BubbleMapHandle,
} from "@/components/market-bubbles/bubble-canvas"
import { Filters } from "@/components/market-bubbles/filters"
import {
  SessionLabel,
  useSectorFrame,
  useSnapshot,
} from "@/components/market-bubbles/use-bubble-view"
import type { ListenerStatus } from "@/components/market-live/use-viewer-socket"
import type { MarketFlow } from "@/lib/bubbles"
import type { BubbleView } from "@/lib/bubble-view"
import type { MarketBubblesSearch } from "@/lib/market-bubbles-search"

/**
 * Market Ocean's market map (spec apinrdw/kumora#908, "Map bubbles"):
 * Market Ocean Bubbles' map and filters over `flow`, the `selected` code's
 * bubble marked. A bubble is a link to `hrefOf` its code; a plain click hands
 * the code to `onSelect`, so the page selects it in place. `freshness` is
 * its pill, above the map.
 */
export function OceanMap({
  flow,
  status,
  clockOffset,
  view,
  onView,
  names,
  selected,
  hrefOf,
  onSelect,
  freshness,
}: {
  flow: MarketFlow
  status: ListenerStatus
  clockOffset: number
  view: BubbleView
  onView: (patch: MarketBubblesSearch) => void
  names: ReadonlyMap<StockCode, string>
  selected: StockCode
  hrefOf: (code: StockCode) => string
  onSelect: (code: StockCode) => void
  freshness: ReactNode
}) {
  const { frame, sectors } = useSectorFrame(flow, view, clockOffset)
  const showSector = useCallback(
    (sector: SectorName) => onView({ sector }),
    [onView]
  )
  const [find, setFind] = useState("")
  const bubbleMap = useRef<BubbleMapHandle>(null)
  const { map, snapshot } = useSnapshot(view, clockOffset)
  return (
    <section
      aria-label="Market map"
      data-flow={status}
      className="@container/map flex min-h-0 flex-1 flex-col gap-2 rounded-lg border border-border bg-card p-2"
    >
      <Filters
        view={view}
        onChange={onView}
        frame={frame}
        find={find}
        onFind={setFind}
        findMatch={() => bubbleMap.current?.match()}
        onSnapshot={snapshot}
        inPane
      />
      <div className="flex flex-wrap items-center gap-2">
        {freshness}
        <SessionLabel frame={frame} />
      </div>
      {frame._tag === "Empty" ? (
        <KEmptyState
          kind="no-data"
          title="Bubbles start with the first trade at 09:00"
          description="Each stock code joins the map with its first regular-board trade of the day."
          className="m-auto"
        />
      ) : (
        // The snapshot reads the map's canvas from here.
        <div ref={map} className="flex min-h-80 flex-1 flex-col">
          <BubbleCanvas
            ref={bubbleMap}
            bubbles={frame._tag === "Shown" ? frame.bubbles : []}
            view={view}
            names={names}
            sectors={sectors}
            search={find}
            selected={selected}
            hrefOf={hrefOf}
            onPick={onSelect}
            onPickSector={showSector}
            className="flex-1"
          />
        </div>
      )}
    </section>
  )
}
