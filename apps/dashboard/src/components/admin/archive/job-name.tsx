import type { ReactNode } from "react"

/** A job's name and what it does, in its row. */
export function JobName({
  id,
  description,
  children,
}: {
  id: string
  description: string
  children: string
}): ReactNode {
  return (
    <>
      <h3 id={id} className="text-sm leading-[22px] font-semibold">
        {children}
      </h3>
      <p className="text-xs leading-[18px] text-muted-foreground">
        {description}
      </p>
    </>
  )
}
