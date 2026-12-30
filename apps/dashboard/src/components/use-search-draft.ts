import { useRouterState } from "@tanstack/react-router"
import { useEffect, useEffectEvent, useState } from "react"

/** The box's text, the search it last sent, and the URL's search it last saw. */
type SearchBox = {
  readonly draft: string
  readonly sent: string
  readonly seen: string
}

/**
 * The text of a search box whose search lives in the URL as `value`, and its
 * setter. `onChange` gets the text once typing pauses for 300 ms, its outer
 * spaces cut with `trim`. The box starts from the URL and then owns its text,
 * so a slow navigation never undoes what is typed. When the URL changes under
 * it (a navigation link, the browser's back), it follows the URL unless
 * something is being typed.
 */
export function useSearchDraft(
  value: string,
  onChange: (value: string) => void,
  { trim = false }: { trim?: boolean } = {}
): readonly [string, (draft: string) => void] {
  const [box, setBox] = useState<SearchBox>({
    draft: value,
    sent: value,
    seen: value,
  })
  // The page stays mounted while the next one loads, and a search sent then
  // would bring the member back to it.
  const leaving = useRouterState({
    select: ({ location, resolvedLocation }) =>
      resolvedLocation !== undefined &&
      resolvedLocation.pathname !== location.pathname,
  })
  const text = trim ? box.draft.trim() : box.draft
  if (box.seen !== value) {
    const ours = value === box.sent
    const idle = text === box.sent
    setBox({
      draft: !ours && idle ? value : box.draft,
      sent: value,
      seen: value,
    })
  }
  const send = useEffectEvent(() => {
    setBox((current) => ({ ...current, sent: text }))
    onChange(text)
  })
  useEffect(() => {
    if (leaving || text === value) return
    const timer = setTimeout(send, 300)
    return () => clearTimeout(timer)
  }, [text, value, leaving])
  return [box.draft, (draft) => setBox((current) => ({ ...current, draft }))]
}
