import { Effect } from "effect"
import { useEffect } from "react"

// Whether a key pressed in `target` is text typed: in a field, or in text
// being edited.
export const isTyped = (target: EventTarget | null) =>
  Effect.sync(
    () =>
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        target.closest("input, textarea, select") !== null)
  )

// Whether `event` asks for a search: a plain `/` outside a text field, where
// it means the character.
export const asksForSearch = Effect.fnUntraced(function* (
  event: KeyboardEvent
) {
  return (
    event.key === "/" &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !(yield* isTyped(event.target))
  )
})

// `onKeyDown` while `on`, heard on the document: before the window, where
// the shell's stock search hears `/` (shell/stock-search.tsx), so a page's
// own key can keep it from there.
// Decision: Investor Harbor's map takes `/` from the shell's stock search
// (apps/dashboard/docs/adr/0170-investor-harbors-map-takes-slash-from-the-shells-stock-search.md)
export function useDocumentKeyDown(
  on: boolean,
  onKeyDown: (event: KeyboardEvent) => void
) {
  useEffect(() => {
    if (!on) return
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [on, onKeyDown])
}
