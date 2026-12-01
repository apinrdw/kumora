// The months wall's keyboard: a grid of months with one tab stop, whose arrow
// keys move between them. A press selects a month; moving doesn't.
import { createRovingFocus, definePrimitive } from "@ui-sdk/core"
import { Effect } from "effect"

type WallOptions = {
  // The selected month, YYYY-MM.
  selected: string
  onSelect: (month: string) => void
}

// Where each arrow goes, in years and months: the newest year is the top row.
const STEP = {
  ArrowUp: [1, 0],
  ArrowDown: [-1, 0],
  ArrowRight: [0, 1],
  ArrowLeft: [0, -1],
} as const

// A type guard, which an Effect can't be.
const isArrow = (key: string): key is keyof typeof STEP => key in STEP

// The month (YYYY-MM) that arrow `key` reaches from `month`, undefined for
// another key. It can be one the wall lacks.
const reached = (month: string, key: string, rtl: boolean) =>
  Effect.sync(() => {
    if (!isArrow(key)) return undefined
    const [years, months] = STEP[key]
    const [year = "", of = ""] = month.split("-")
    const to = Number(of) + (rtl ? -months : months)
    return `${Number(year) + years}-${String(to).padStart(2, "0")}`
  })

export const wallGrid = definePrimitive({
  name: "months-wall",
  options: { selected: "string", onSelect: "callback" },
  state: ({ selected }: WallOptions) => ({
    selected,
    // The month with the tab stop.
    focused: null as string | null,
  }),
  sync: ({ selected }) => ({ selected }),
  api: (context) => ({
    roving: createRovingFocus<
      { selected: string; focused: string | null },
      { value: string }
    >(context, {
      slot: "month",
      key: "focused",
      preferred: ({ key }) => key === context.store.get().selected,
      claims: (state, { key }) => key === state.selected,
      // `items` are in the page's order: the newest year first, each from
      // January. Past an edge the focus stays.
      move: (event, { from, items, rtl }) => {
        const corner = event.ctrlKey || event.metaKey
        const row = corner
          ? items
          : items.filter(({ key }) => key.startsWith(from.key.slice(0, 4)))
        if (event.key === "Home") return row.at(0)?.key
        if (event.key === "End") return row.at(-1)?.key
        if (corner || event.altKey) return undefined
        const to = Effect.runSync(reached(from.key, event.key, rtl))
        return to === undefined || items.some(({ key }) => key === to)
          ? to
          : from.key
      },
    }),
    select: (month: string) => context.options().onSelect(month),
  }),
  slots: (slot) => ({
    root: slot({
      role: "grid",
      keys: [...(Object.keys(STEP) as Array<keyof typeof STEP>), "Home", "End"],
      on: {
        keydown: (event, { api }) => {
          const month =
            event.target instanceof Element
              ? event.target.closest<HTMLElement>("button")
              : null
          if (month) api.roving.keydown(event, month)
        },
      },
    }),
    month: slot<{ value: string }>({
      props: { value: "string" },
      attrs: (state, part) => ({
        type: "button",
        "aria-pressed": String(state.selected === part.key),
        tabindex: part.api.roving.tabIndex(state, part),
      }),
      press: ({ api, key }) => api.select(key),
      bind: (el, part) => part.api.roving.bind(el, part),
    }),
  }),
  agent: { actions: ["select"] },
})
