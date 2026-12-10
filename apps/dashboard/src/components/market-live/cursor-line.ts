import { Effect } from "effect"
import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  Time,
} from "lightweight-charts"

import { logicalX } from "./logical-x"

// Draws the replay cursor as a 2-pixel vertical line at a logical bar
// position, over the candles. `host` takes the drawn x, its minute's centre
// and the bar spacing (CSS px) as data-cursor-x, data-cursor-minute-x and
// data-bar-spacing: the canvas has no text, and the page e2e reads them.
export class CursorLine implements ISeriesPrimitive<Time> {
  private logical: number | undefined
  private attachedTo: SeriesAttachedParameter<Time> | undefined
  private readonly renderer: IPrimitivePaneRenderer = {
    draw: (target) =>
      target.useBitmapCoordinateSpace((scope) => {
        const timeScale = this.attachedTo?.chart.timeScale()
        if (timeScale === undefined || this.logical === undefined) return
        const x = Effect.runSync(logicalX(timeScale, this.logical))
        const centre = Effect.runSync(
          logicalX(timeScale, Math.floor(this.logical))
        )
        if (x === null || centre === null) return
        const spacing = timeScale.options().barSpacing
        this.host.dataset["cursorX"] = x.toFixed(2)
        this.host.dataset["cursorMinuteX"] = centre.toFixed(2)
        this.host.dataset["barSpacing"] = spacing.toFixed(2)
        scope.context.fillStyle = this.color
        const width = Math.max(2, Math.floor(2 * scope.horizontalPixelRatio))
        scope.context.fillRect(
          Math.round(x * scope.horizontalPixelRatio - width / 2),
          0,
          width,
          scope.bitmapSize.height
        )
      }),
  }
  private readonly views: ReadonlyArray<IPrimitivePaneView> = [
    { zOrder: () => "top", renderer: () => this.renderer },
  ]

  constructor(
    private readonly color: string,
    private readonly host: HTMLElement
  ) {}

  attached(parameter: SeriesAttachedParameter<Time>) {
    this.attachedTo = parameter
  }

  detached() {
    this.attachedTo = undefined
  }

  setLogical(logical: number | undefined) {
    if (logical === this.logical) return
    this.logical = logical
    this.attachedTo?.requestUpdate()
  }

  paneViews() {
    return this.views
  }
}
