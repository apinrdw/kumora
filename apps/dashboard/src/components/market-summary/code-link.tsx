import { Link } from "@tanstack/react-router"
import type { StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { useState, type ReactNode, type SyntheticEvent } from "react"

import { kFocus } from "@/components/k/styles"

/** A stock code that opens its stock page, and that `LinkedCodes` lights. */
export function CodeLink({ code }: { code: StockCode }) {
  return (
    <Link
      to="/stocks/$code"
      params={{ code }}
      data-code={code}
      className={cn("num rounded-xs font-[650] hover:underline", kFocus)}
    >
      {code}
    </Link>
  )
}

/**
 * Lights the row of the stock code pointed at, or focused, in every list
 * `children` holds. The one rule names the code, so no list re-renders.
 */
export function LinkedCodes({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  const [code, setCode] = useState<string>()
  const light = ({ target }: SyntheticEvent) =>
    setCode(
      target instanceof Element
        ? target.closest("tr, li")?.querySelector<HTMLElement>("[data-code]")
            ?.dataset["code"]
        : undefined
    )
  const clear = () => setCode(undefined)
  return (
    <div
      className={className}
      onPointerOver={light}
      onPointerLeave={clear}
      onFocus={light}
      onBlur={clear}
    >
      {code !== undefined && (
        <style>{`:is(tr:has([data-code="${code}"]) > td, li:has([data-code="${code}"])) { background: var(--bg-elevated) }`}</style>
      )}
      {children}
    </div>
  )
}
