import { ArchiveCard } from "./archive-card"
import type { KindGrids } from "./kind-grids"
import {
  ParseCoverageGrid,
  type ParseCoverageGridProps,
  ParseCoverageLegend,
} from "./parse-coverage-card"

/** The three panes' middle one: every kind's grid, open, under one legend.
 * It has none until `three`, while the kinds' rows may still hold them. */
export function ParseCoveragePane<Kind extends string>({
  kinds,
  grids,
  three,
}: {
  kinds: ReadonlyArray<{
    readonly kind: Kind
    readonly grid: ParseCoverageGridProps
  }>
  grids: KindGrids<Kind>
  three: boolean
}) {
  return (
    <ArchiveCard title="Parse coverage" aside={<ParseCoverageLegend missing />}>
      <div className="-mx-5 -my-5 divide-y divide-border">
        {three &&
          kinds.map(({ kind, grid }) => (
            <div key={kind} className="px-5 py-4">
              <ParseCoverageGrid grid={grid} view={grids(kind).view} />
            </div>
          ))}
      </div>
    </ArchiveCard>
  )
}
