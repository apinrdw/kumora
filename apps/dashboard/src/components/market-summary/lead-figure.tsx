import type { ReactNode } from "react"

/** A lead panel section's heading over its one large figure and the line under it. */
export function LeadFigure({
  id,
  title,
  figure,
  note,
  children,
}: {
  id: string
  title: string
  figure: ReactNode
  /** What the figure counts, across from the title. */
  note?: string
  children: ReactNode
}) {
  return (
    <div className="shrink-0">
      <div className="flex justify-between gap-3 text-[13px] leading-[18px]">
        <h2 id={id} className="text-secondary-text">
          {title}
        </h2>
        {note !== undefined && (
          <span className="text-[12px] text-muted-foreground">{note}</span>
        )}
      </div>
      <div className="num text-[28px] leading-[34px] font-[650]">{figure}</div>
      <div className="flex flex-wrap items-center gap-x-3 text-[13px] text-muted-foreground">
        {children}
      </div>
    </div>
  )
}
