// @vitest-environment happy-dom
// The options page over a fake chrome.storage: its states, its forms and
// the names its controls carry.
import { assert, it } from "@effect/vitest"
import { createAgent } from "@ui-sdk/react/agent"
import { Effect } from "effect"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, vi } from "vitest"

import { OptionsPage } from "../src/options/options-page.tsx"

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
// The targets answer no day status.
vi.stubGlobal("fetch", () =>
  Effect.runPromise(Effect.sync(() => new Response("", { status: 500 })))
)
vi.stubGlobal("__PRODUCTION_DASHBOARD__", "https://production.test")
Element.prototype.getAnimations = () => []
Element.prototype.checkVisibility = () => true

type Stored = Record<string, unknown>
type Listener = (changes: Stored, area: string) => void

const stores: Record<"local" | "session", Stored> = { local: {}, session: {} }
const listeners = new Set<Listener>()

const area = (name: keyof typeof stores) => ({
  get: (keys: string | ReadonlyArray<string> | null) => {
    const all = stores[name]
    const wanted = keys === null ? Object.keys(all) : [keys].flat()
    return Effect.runPromise(
      Effect.sync(() =>
        Object.fromEntries(
          wanted.filter((key) => key in all).map((key) => [key, all[key]])
        )
      )
    )
  },
  set: (items: Stored) => {
    Object.assign(stores[name], items)
    const changes = Object.fromEntries(
      Object.entries(items).map(([key, newValue]) => [key, { newValue }])
    )
    for (const listener of listeners) listener(changes, name)
    return Effect.runPromise(Effect.void)
  },
  remove: () => Effect.runPromise(Effect.void),
})

vi.stubGlobal("chrome", {
  runtime: { getManifest: () => ({ version: "0" }) },
  storage: {
    local: area("local"),
    session: area("session"),
    onChanged: {
      addListener: (listener: Listener) => listeners.add(listener),
      removeListener: (listener: Listener) => listeners.delete(listener),
    },
  },
})

const agent = createAgent()
let root: ReturnType<typeof createRoot> | undefined

beforeEach(() => {
  stores.local = {}
  stores.session = {}
})

afterEach(() => {
  vi.useRealTimers()
  act(() => root?.unmount())
  root = undefined
  document.body.innerHTML = ""
})

const settle = Effect.promise(() =>
  act(() => Effect.runPromise(Effect.sleep(20)))
)

const renderPage = Effect.fnUntraced(function* (
  stored: Partial<typeof stores> = {}
) {
  Object.assign(stores, stored)
  const container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  act(() => root?.render(<OptionsPage />))
  yield* settle
})

const find = (selector: string) => {
  const found = document.querySelector<HTMLElement>(selector)
  assert(found, `no ${selector}`)
  return found
}
const button = (text: string) => {
  const found = [...document.querySelectorAll<HTMLElement>("button, a")].find(
    (each) => each.textContent === text
  )
  assert(found, `no ${text} button`)
  return found
}
const tone = (label: string) =>
  find(`output[aria-label="${label}"]`).closest<HTMLElement>("[data-tone]")
    ?.dataset.tone

const type = Effect.fnUntraced(function* (id: string, value: string) {
  const input = find(`#${id}`) as HTMLInputElement
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set?.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  yield* settle
})

const press = Effect.fnUntraced(function* (text: string) {
  act(() => button(text).click())
  yield* settle
})

it.live(
  "every control has a name an agent can find it by, and no secret shows",
  () =>
    Effect.gen(function* () {
      yield* renderPage({
        local: { settings: { productionToken: "prod-token-41", extra: null } },
      })
      yield* type("ajaib-pin", "654321")
      const entries = agent
        .snapshot()
        .filter((entry) => !entry.offPage && entry.component !== "more")
      for (const entry of entries)
        expect(entry.label, `${entry.component} ${entry.ref}`).toBeTruthy()
      const labels = entries.map((entry) => entry.label)
      for (const label of [
        "Ajaib PIN",
        "Sign in",
        "Run now",
        "Pause",
        "Relay the code list now",
        "Production ingest token",
        "Extra target URL",
        "Extra target ingest token",
        "Save",
        "Copy diagnostics",
      ])
        expect(labels.filter((each) => each === label)).toEqual([label])
      const text = JSON.stringify(entries)
      expect(text).not.toContain("prod-token-41")
      expect(text).not.toContain("654321")
    })
)

it.live("an agent can fill the extra target and save it", () =>
  Effect.gen(function* () {
    yield* renderPage()
    const result = yield* Effect.promise(() =>
      agent.act({
        steps: [
          {
            ref: "Extra target URL",
            action: "setValue",
            args: ["https://staging.test/market-live"],
          },
          { ref: "Extra target ingest token", action: "setValue", args: ["t"] },
          { ref: "Save", action: "press" },
        ],
      })
    )
    expect(result.error).toBeUndefined()
    yield* settle
    expect(stores.local.settings).toEqual({
      productionToken: "",
      extra: { origin: "https://staging.test", token: "t" },
    })
  })
)

it.live(
  "a bad extra target URL is marked on its field, and an edit clears the answer",
  () =>
    Effect.gen(function* () {
      yield* renderPage()
      yield* type("extra-target-url", "not a url")
      yield* press("Save")
      const url = find("#extra-target-url")
      expect(url.getAttribute("aria-invalid")).toBe("true")
      expect(document.activeElement).toBe(url)
      expect(document.body.textContent).toContain("Enter the extra target's")
      expect(stores.local.settings).toBeUndefined()

      yield* type("extra-target-url", "https://staging.test")
      expect(url.getAttribute("aria-invalid")).not.toBe("true")
      yield* press("Save")
      expect(document.body.textContent).toContain("Saved.")
      yield* type("production-ingest-token", "x")
      expect(document.body.textContent).not.toContain("Saved.")
    })
)

it.live(
  "a PIN that isn't 6 digits is refused on its field and never stored",
  () =>
    Effect.gen(function* () {
      yield* renderPage()
      yield* type("ajaib-pin", "123")
      yield* press("Sign in")
      const pin = find("#ajaib-pin") as HTMLInputElement
      expect(pin.getAttribute("aria-invalid")).toBe("true")
      expect(document.activeElement).toBe(pin)
      expect(stores.session).toEqual({})

      yield* type("ajaib-pin", "654321")
      expect(stores.session).toEqual({})
      yield* press("Sign in")
      expect(Object.values(stores.session)).toContain("654321")
      expect(pin.value).toBe("")
    })
)

it.live("a state that needs the owner links to the field that fixes it", () =>
  Effect.gen(function* () {
    yield* renderPage({
      session: {
        targetStates: { production: "rejected-token", extra: "off" },
        ajaibLock: { state: "locked", reason: "no-pin" },
      },
    })
    expect(tone("Production state")).toBe("action")
    expect(tone("Extra target state")).toBe("quiet")
    expect(tone("Ajaib tab lock")).toBe("action")
    expect(button("Fix Production token").getAttribute("href")).toBe(
      "#production-ingest-token"
    )
    find("#production-ingest-token")
    expect(button("Enter the PIN").getAttribute("href")).toBe("#ajaib-pin")
    find("#ajaib-pin")
    expect(document.body.textContent).not.toContain("Fix extra target token")
  })
)

it.live("a state no field fixes has no link", () =>
  Effect.gen(function* () {
    yield* renderPage({
      session: {
        targetStates: { production: "reload-extension", extra: "retrying" },
        ajaibLock: { state: "locked", reason: "not-typed" },
        brokerCodesProgress: { state: "paused", cause: "signed-out" },
      },
    })
    expect(tone("Production state")).toBe("action")
    expect(tone("Extra target state")).toBe("warning")
    expect(tone("Stockbit tab state")).toBe("action")
    expect(document.querySelectorAll("a")).toHaveLength(0)
  })
)

it.live("a walk with a known total shows its progress", () =>
  Effect.gen(function* () {
    yield* renderPage({
      session: {
        brokerCodesProgress: {
          state: "walking",
          walk: "newest",
          day: "2026-11-27",
          feed: "Stockbit",
          trades: { fetched: 460_000, of: 1_000_000, perSecond: 300 },
        },
      },
    })
    const bar = find('[role="progressbar"]')
    expect(bar.getAttribute("aria-label")).toBe("Walk progress")
    expect(bar.getAttribute("aria-valuenow")).toBe("460000")
    expect(bar.getAttribute("aria-valuetext")).toBe(
      "460,000 of 1,000,000 trades"
    )
  })
)

it.live(
  "the corporate actions card shows when they were last fetched, and why the last try failed",
  () =>
    Effect.gen(function* () {
      const at = (wib: string) => Date.parse(`${wib}+07:00`)
      yield* renderPage({
        local: {
          corporateActions: {
            date: "2026-12-23",
            replies: [],
            fetchedAt: at("2026-12-22T08:40:05"),
            failure: { at: at("2026-12-23T08:45:00"), reason: "signed-out" },
          },
        },
      })
      expect(
        find('output[aria-label="Corporate actions last fetched"]').textContent
      ).toBe("22 Dec 08:40 WIB")
      expect(
        find('output[aria-label="Corporate actions failure"]').textContent
      ).toBe(
        "23 Dec 08:45 WIB: Stockbit signed out. It waits for a sign-in in the Stockbit tab."
      )
      act(() => {
        void chrome.storage.local.set({
          corporateActions: {
            date: "2026-12-23",
            replies: [],
            fetchedAt: at("2026-12-23T08:50:00"),
          },
        })
      })
      yield* settle
      expect(
        find('output[aria-label="Corporate actions last fetched"]').textContent
      ).toBe("23 Dec 08:50 WIB")
      expect(
        find('output[aria-label="Corporate actions failure"]').textContent
      ).toBe("None")
    })
)

it.live("before any fetch the corporate actions card says never", () =>
  Effect.gen(function* () {
    yield* renderPage()
    expect(
      find('output[aria-label="Corporate actions last fetched"]').textContent
    ).toBe("Never")
    expect(
      find('output[aria-label="Corporate actions backfill"]').textContent
    ).toBe("Not started")
  })
)

it.live(
  "the corporate actions card shows the backfill's progress, then when it was done",
  () =>
    Effect.gen(function* () {
      vi.useFakeTimers({
        toFake: ["Date"],
        now: Date.parse("2026-12-23T09:00:00+07:00"),
      })
      const lists = (years: ReadonlyArray<number>) =>
        years.flatMap((year) =>
          ["stocksplit", "reversesplit", "rightissue", "bonus"].map((list) => ({
            type: list,
            year,
          }))
        )
      yield* renderPage({
        local: {
          corporateActionsBackfill: { kept: lists([2025]).slice(0, 2) },
        },
      })
      expect(
        find('output[aria-label="Corporate actions backfill"]').textContent
      ).toBe("2 of 8 lists kept (2025–2026)")
      yield* Effect.promise(() =>
        chrome.storage.local.set({
          corporateActionsBackfill: {
            kept: lists([2025, 2026]),
            completedAt: Date.parse("2026-12-23T08:41:00+07:00"),
          },
        })
      )
      yield* settle
      expect(
        find('output[aria-label="Corporate actions backfill"]').textContent
      ).toBe("Done 23 Dec 08:41 WIB: 8 of 8 lists kept (2025–2026)")
      // A week on it runs again: what it has kept since, and when it last
      // kept them all.
      yield* Effect.promise(() =>
        chrome.storage.local.set({
          corporateActionsBackfill: {
            kept: lists([2025]),
            completedAt: Date.parse("2026-12-16T08:41:00+07:00"),
          },
        })
      )
      yield* settle
      expect(
        find('output[aria-label="Corporate actions backfill"]').textContent
      ).toBe("4 of 8 lists kept (2025–2026), last done 16 Dec 08:41 WIB")
    })
)
