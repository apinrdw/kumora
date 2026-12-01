// The terms and values of an opened thing's detail: a parse coverage cell's or
// a run's.
import type { ReactNode } from "react"

export function DetailList({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-1">
      {children}
    </dl>
  )
}

export function Detail({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <>
      <dt className="text-secondary-text">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  )
}
