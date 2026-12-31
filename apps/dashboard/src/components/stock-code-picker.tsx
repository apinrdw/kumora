import { IconSearch } from "@tabler/icons-react"
import { searchStockCodes, type StockCode } from "@workspace/client"
import type { ListedCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import {
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react"
import type { KeyboardEvent, Ref } from "react"

import { KInput } from "@/components/k/input"
import { FEED_LABEL } from "@/lib/feed-label"

import type { StockCodeList } from "./use-stock-code-list"

// The most matches a search shows.
const SHOWN = 50

const KIND_TAG: Record<ListedCode["kind"], string | undefined> = {
  share: undefined,
  index: "Index",
  warrant: "Warrant",
  right: "Right",
}

const EMPTY_TEXT: Record<StockCodeList["_tag"], string> = {
  Loading: "Loading codes…",
  Ready: "No code matches.",
  Missing: `No code list for this day yet. The relay sends it from the ${FEED_LABEL.Ajaib} tab.`,
}

export type StockCodePickerProps = {
  list: StockCodeList
  onPick: (code: StockCode) => void
  label: string
  /** The list shows while the input has focus; `always` keeps it open (the palette). */
  open?: "focus" | "always"
  shortcut?: string
  placeholder?: string
  className?: string
  inputRef?: Ref<HTMLInputElement>
  /** Called as the input takes focus, before the list shows, and once the page
   * hydrates with the focus already there. */
  onFocus?: () => void
}

// A picker's input keys: arrows move the active match among `count`, Enter
// picks it, and, for a list that `closes` on blur, leaves the input, as
// Escape does after clearing the query.
export const comboboxKeyDown = (
  event: KeyboardEvent<HTMLInputElement>,
  options: {
    readonly count: number
    readonly setActive: (update: (current: number) => number) => void
    // Undefined with no match to pick.
    readonly pick: (() => void) | undefined
    readonly clear: () => void
    readonly closes: boolean
  }
) => {
  const { count, setActive, pick, clear, closes } = options
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault()
    const step = event.key === "ArrowDown" ? 1 : -1
    setActive((current) => Math.max(0, Math.min(count - 1, current + step)))
  } else if (event.key === "Enter" && pick) {
    event.preventDefault()
    pick()
    if (closes) event.currentTarget.blur()
  } else if (event.key === "Escape" && closes) {
    clear()
    event.currentTarget.blur()
  }
}

// Whether the picker's input has focus. `onTake` gets what the input holds as
// it takes it. React hears nothing from before it hydrates the page, so an
// input focused by then, inside `box`, takes its focus here, with what was
// typed in it.
function useInputFocus(onTake: (typed: string) => void) {
  const [focused, setFocused] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const take = (input: HTMLInputElement) => {
    onTake(input.value)
    setFocused(true)
  }
  const onMount = useEffectEvent(() => {
    const input = document.activeElement
    if (input instanceof HTMLInputElement && box.current?.contains(input))
      take(input)
  })
  useEffect(() => onMount(), [])
  return { focused, box, take, leave: () => setFocused(false) }
}

// A combobox over the day's stock codes: type to filter, arrows to move,
// Enter or a click to pick. Shares rank above warrants and rights.
export function StockCodePicker({
  list,
  onPick,
  label,
  open = "focus",
  shortcut,
  placeholder = "Search code or name",
  className,
  inputRef,
  onFocus,
}: StockCodePickerProps) {
  const listId = useId()
  const [query, setQuery] = useState("")
  const { focused, box, take, leave } = useInputFocus((typed) => {
    onFocus?.()
    setQuery(typed)
  })
  const [active, setActive] = useState(0)
  const matches = useMemo(
    () =>
      list._tag === "Ready"
        ? Effect.runSync(searchStockCodes(list.codes, query, SHOWN))
        : [],
    [list, query]
  )
  const expanded = open === "always" || focused
  const activeMatch = matches[Math.min(active, matches.length - 1)]

  const pick = (code: StockCode) => {
    setQuery("")
    setActive(0)
    onPick(code)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) =>
    comboboxKeyDown(event, {
      count: matches.length,
      setActive,
      pick: activeMatch && (() => pick(activeMatch.code)),
      clear: () => setQuery(""),
      closes: open === "focus",
    })

  return (
    <div ref={box} className={cn("relative", className)}>
      <KInput
        ref={inputRef}
        label={label}
        hideLabel
        icon={IconSearch}
        shortcut={shortcut}
        placeholder={placeholder}
        role="combobox"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          expanded && activeMatch ? `${listId}-${activeMatch.code}` : undefined
        }
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setActive(0)
        }}
        onFocus={(event) => take(event.currentTarget)}
        onBlur={leave}
        onKeyDown={onKeyDown}
      />
      {expanded && (
        <div
          id={listId}
          role="listbox"
          aria-label={label}
          className={cn(
            "max-h-80 overflow-y-auto rounded-sm border border-border bg-popover py-1 text-[13px]",
            open === "focus" &&
              "shadow-modal absolute inset-x-0 top-full z-20 mt-1"
          )}
        >
          {matches.length === 0 && (
            <div className="px-3 py-1.5 text-muted-foreground">
              {EMPTY_TEXT[list._tag]}
            </div>
          )}
          {matches.map((listed) => {
            const tag = KIND_TAG[listed.kind]
            return (
              <div
                key={listed.code}
                id={`${listId}-${listed.code}`}
                role="option"
                aria-selected={listed === activeMatch}
                className={cn(
                  "flex cursor-pointer items-baseline gap-2 px-3 py-1.5",
                  listed === activeMatch && "bg-elevated"
                )}
                // Before the input's blur closes the list.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(listed.code)}
                // Focus stays in the input; this covers an option that took it.
                tabIndex={-1}
                onKeyDown={(event) => {
                  if (event.key === "Enter") pick(listed.code)
                }}
              >
                <span className="w-24 shrink-0 font-semibold">
                  {listed.code}
                </span>
                <span className="truncate text-muted-foreground">
                  {listed.name}
                </span>
                {tag && (
                  <span className="ml-auto shrink-0 rounded-xs border border-border px-1 text-[11px] text-muted-foreground">
                    {tag}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
