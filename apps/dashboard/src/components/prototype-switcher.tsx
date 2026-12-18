// PROTOTYPE, throwaway: a floating bar that cycles a page's ?variant= while
// its layouts are judged. Hidden on production (the dashboard's
// workers.dev host), shown on preview stages, staging and dev.
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react"
import { useEffect, useSyncExternalStore } from "react"

const PRODUCTION_HOST = "kumora-dashboard.kumora.workers.dev"

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))

// The variant in the URL, kept in the URL with replaceState so a reload or a
// shared link opens it.
const CHANGED = "prototype-variant"
const subscribe = (onChange: () => void) => {
  window.addEventListener(CHANGED, onChange)
  window.addEventListener("popstate", onChange)
  return () => {
    window.removeEventListener(CHANGED, onChange)
    window.removeEventListener("popstate", onChange)
  }
}
const never = () => () => {}

export function useVariant<K extends string>(
  keys: ReadonlyArray<K>,
  fallback: K
) {
  const asked = useSyncExternalStore(
    subscribe,
    () => new URLSearchParams(window.location.search).get("variant"),
    () => null
  )
  const variant = keys.find((key) => key === asked) ?? fallback
  const set = (next: K) => {
    const url = new URL(window.location.href)
    url.searchParams.set("variant", next)
    window.history.replaceState(window.history.state, "", url)
    window.dispatchEvent(new Event(CHANGED))
  }
  return [variant, set] as const
}

export function PrototypeSwitcher<K extends string>({
  variants,
  current,
  onVariant,
}: {
  variants: ReadonlyArray<{ key: K; name: string }>
  current: K
  onVariant: (key: K) => void
}) {
  const shown = useSyncExternalStore(
    never,
    () => window.location.hostname !== PRODUCTION_HOST,
    () => false
  )
  const at = Math.max(
    0,
    variants.findIndex(({ key }) => key === current)
  )
  const step = (by: number) => {
    const next = variants[(at + by + variants.length) % variants.length]
    if (next) onVariant(next.key)
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target) || event.metaKey || event.ctrlKey) return
      if (event.key === "ArrowLeft") step(-1)
      if (event.key === "ArrowRight") step(1)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })
  if (!shown) return null
  const variant = variants[at]
  return (
    <div className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border-2 border-fuchsia-400 bg-black px-1.5 py-1 text-[13px] font-semibold text-white shadow-2xl">
      <button
        type="button"
        aria-label="Previous variant"
        onClick={() => step(-1)}
        className="rounded-full p-1.5 hover:bg-white/15"
      >
        <IconChevronLeft className="size-4" />
      </button>
      <span className="min-w-56 px-2 text-center">
        <span className="text-fuchsia-300">PROTOTYPE</span> {variant?.key} ·{" "}
        {variant?.name}{" "}
        <span className="text-white/50">
          {at + 1}/{variants.length}
        </span>
      </span>
      <button
        type="button"
        aria-label="Next variant"
        onClick={() => step(1)}
        className="rounded-full p-1.5 hover:bg-white/15"
      >
        <IconChevronRight className="size-4" />
      </button>
    </div>
  )
}
