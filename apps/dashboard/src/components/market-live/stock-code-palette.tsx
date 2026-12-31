import type { StockCode } from "@workspace/client"
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import { useEffect, useState } from "react"

import { StockCodePicker } from "@/components/stock-code-picker"
import type { StockCodeList } from "@/components/use-stock-code-list"

// The keyboard palette: Ctrl/⌘+K anywhere opens a search over the day's
// codes, focused (the dialog focuses its first field); picking one selects
// it. `/` is the Shell header's stock search.
export function StockCodePalette({
  list,
  onPick,
}: {
  list: StockCodeList
  onPick: (code: StockCode) => void
}) {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const commandK =
        (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k"
      if (!commandK) return
      event.preventDefault()
      setOpen(true)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="top-24 translate-y-0 sm:max-w-md">
        <DialogTitle>Go to code</DialogTitle>
        <StockCodePicker
          list={list}
          label="Go to code"
          open="always"
          onPick={(code) => {
            setOpen(false)
            onPick(code)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
