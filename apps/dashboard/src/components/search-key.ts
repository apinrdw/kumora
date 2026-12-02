import { Effect } from "effect"

// Whether a key pressed in `target` is text typed.
const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT")

// Whether `event` asks for a search: a plain `/` outside a text field, where
// it means the character.
export const asksForSearch = (event: KeyboardEvent) =>
  Effect.sync(
    () =>
      event.key === "/" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !isEditable(event.target)
  )
