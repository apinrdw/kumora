// Investor Harbor's search (spec apinrdw/kumora#733, story 2): a combobox
// over the stocks, holders and ultimate beneficial owners the map's day lists,
// by code or name.
// Type to filter, arrows to move, Enter or a click to pick.
import { IconSearch } from "@tabler/icons-react"
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
} from "@ui-sdk/react/combobox"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type RefObject, useMemo, useRef, useState } from "react"

import { asksForSearch, useDocumentKeyDown } from "@/components/search-key"
import { FIELD_HEIGHT, fieldControl } from "@/components/k/input"
import { type FocusMatch, findFoci } from "@/lib/investor-harbor-find"

import type { FocusListState } from "./use-focus-list"

// The most matches a search shows.
const SHOWN = 50

const EMPTY_TEXT: Record<FocusListState["_tag"], string> = {
  Loading: "Loading stocks and holders…",
  Ready: "No stock, holder or ultimate beneficial owner matches.",
}

const valueOf = (match: FocusMatch) =>
  match.kind === "stock"
    ? match.code
    : match.kind === "holder"
      ? `holder ${match.key}`
      : `owner ${match.of ?? ""} ${match.key}`

// What a match that is no stock is.
const kindOf = (match: Exclude<FocusMatch, { kind: "stock" }>) =>
  Effect.succeed(
    match.kind === "holder"
      ? match.reportedAs !== undefined
        ? "Holder · ultimate beneficial owner"
        : "Holder"
      : match.of === undefined
        ? "Ultimate beneficial owner"
        : `Ultimate beneficial owner of ${match.of}`
  )

export type FocusPickerProps = {
  state: FocusListState
  onPick: (match: FocusMatch) => void
  className?: string
  // Whether `/` outside a text field focuses it, in place of the shell's
  // stock search.
  shortcut?: boolean
}

// `/` focuses `input`: heard on the document, before the window, where the
// shell's stock search hears it (shell/stock-search.tsx), which it keeps it
// from.
// Decision: Investor Harbor's map takes `/` from the shell's stock search
// (apps/dashboard/docs/adr/0170-investor-harbors-map-takes-slash-from-the-shells-stock-search.md)
function useShortcut(on: boolean, input: RefObject<HTMLInputElement | null>) {
  useDocumentKeyDown(on, (event) => {
    if (!Effect.runSync(asksForSearch(event))) return
    event.preventDefault()
    event.stopPropagation()
    input.current?.focus()
  })
}

export function FocusPicker({
  state,
  onPick,
  className,
  shortcut = false,
}: FocusPickerProps) {
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useShortcut(shortcut, input)
  const matches = useMemo(
    () =>
      state._tag === "Ready"
        ? Effect.runSync(findFoci(state.list, query, SHOWN))
        : [],
    [state, query]
  )

  return (
    <Combobox
      value={null}
      onValueChange={(value) => {
        const match = matches.find((each) => valueOf(each) === value)
        if (match === undefined) return
        setQuery("")
        onPick(match)
      }}
      query={query}
      onQueryChange={(next, details) => {
        // Choosing writes the item's label; the search empties instead.
        if (details.reason !== "item-press") setQuery(next)
      }}
      open={open}
      onOpenChange={setOpen}
      filter={false}
      autoHighlight
    >
      <div className={cn("relative flex items-center", className)}>
        <ComboboxLabel className="sr-only">Focus</ComboboxLabel>
        <IconSearch
          aria-hidden
          stroke={1.75}
          className="pointer-events-none absolute left-3 size-4.5 text-muted-foreground"
        />
        <ComboboxInput
          ref={input}
          placeholder="Search a stock or holder"
          spellCheck={false}
          onFocus={() => setOpen(true)}
          className={cn(
            fieldControl,
            FIELD_HEIGHT.sm,
            // A finger's height on a phone, which has no `/` to press.
            // Decision: on a phone, Investor Harbor's controls take a 44 px tap
            // (apps/dashboard/docs/adr/0190-on-a-phone-investor-harbors-controls-take-a-44-px-tap.md)
            "pl-9 max-md:h-11 max-md:pr-3",
            shortcut ? "pr-9" : "pr-3"
          )}
        />
        {shortcut && (
          <kbd className="num pointer-events-none absolute right-2 rounded-xs border border-border px-1 text-[11px] leading-4 text-muted-foreground max-md:hidden">
            /
          </kbd>
        )}
      </div>
      <ComboboxContent
        sideOffset={4}
        className="shadow-modal z-20 max-h-[min(20rem,var(--list-height))] w-(--anchor-width) overflow-y-auto rounded-sm border border-border bg-popover py-1 text-[13px] [--list-height:var(--available-height)]"
      >
        {/* Always on the page, but without text while something matches: it
            takes no room then. */}
        <ComboboxEmpty className="text-muted-foreground not-empty:px-3 not-empty:py-1.5">
          {EMPTY_TEXT[state._tag]}
        </ComboboxEmpty>
        <ComboboxList aria-label="Focus">
          {matches.map((match) => (
            <ComboboxItem
              key={valueOf(match)}
              value={valueOf(match)}
              label={match.kind === "stock" ? match.code : match.name}
              className={cn(
                "data-highlighted:bg-elevated flex cursor-pointer items-baseline gap-x-2 gap-y-0.5 px-3 py-1.5",
                // What an owner is may not fit beside its name.
                match.kind !== "stock" && "flex-wrap"
              )}
            >
              {match.kind === "stock" ? (
                <>
                  <span className="w-16 shrink-0 font-semibold">
                    {match.code}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {match.name}
                  </span>
                </>
              ) : (
                <>
                  <span className="max-w-full truncate">{match.name}</span>
                  <span className="ml-auto shrink-0 rounded-xs border border-border px-1 text-[11px] text-muted-foreground">
                    {Effect.runSync(kindOf(match))}
                  </span>
                </>
              )}
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
