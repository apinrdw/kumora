// The Investor Harbor bench's page: the real graph, worker and styles on a
// synthetic hub (hub.ts, `?nodes=300&focus=stock&height=480`), and a recorder of its frames. The bench,
// apps/e2e/bench/investor-harbor.bench.ts, drives it.
import { useEffect, useState } from "react"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"

import "./styles.css"
import { InvestorHarborGraph } from "@/components/investor-harbor/investor-harbor-graph"

import type { Filter } from "@/lib/investor-harbor-filters"

import { hub } from "./hub"

// A frame's stamp, and whether the next picture was still laid out in it.
interface Stamp {
  readonly at: number
  readonly busy: boolean
}

const stamps: Array<Stamp> = []
const NONE: ReadonlySet<Filter> = new Set()

let recording = false
// Nothing drawn yet, or the next picture still laid out: the map, as
// map-drawing.tsx describes its role.
const busy = () => {
  const map = document.querySelector('svg[aria-roledescription="chart"]')
  return map === null || map.hasAttribute("aria-busy")
}

const record = (at: number) => {
  if (!recording) return
  stamps.push({ at, busy: busy() })
  requestAnimationFrame(record)
}

interface InvestorHarborBench {
  readonly refocus: () => void
  readonly toggleOffList: () => void
  // Hides or shows a legend's entry.
  readonly toggle: (filter: Filter) => void
  // Takes the map away, and mounts it anew.
  readonly close: () => void
  readonly open: () => void
  readonly start: () => void
  readonly stop: () => ReadonlyArray<Stamp>
}

declare global {
  interface Window {
    investorHarborBench?: InvestorHarborBench
  }
}

const params = new URLSearchParams(location.search)
const size = Number(params.get("nodes") ?? 200)
const kind = params.get("focus") === "holder" ? "holder" : "stock"
// 480 px, as the frame was when apinrdw/kumora#777 was measured.
const height = Number(params.get("height") ?? 480)
// The graphs are made once: a click or a toggle makes none in the app either.
const hubs = [hub(size, 0, kind), hub(size, 1, kind)] as const

function Page() {
  const [which, setWhich] = useState<0 | 1>(0)
  const [hidden, setHidden] = useState(NONE)
  const [opened, setOpened] = useState(true)
  useEffect(() => {
    const toggle = (filter: Filter) => {
      const next = new Set(hidden)
      if (!next.delete(filter)) next.add(filter)
      flushSync(() => setHidden(next))
    }
    window.investorHarborBench = {
      refocus: () => flushSync(() => setWhich(which === 0 ? 1 : 0)),
      toggleOffList: () => toggle("off list"),
      toggle,
      close: () => flushSync(() => setOpened(false)),
      open: () => flushSync(() => setOpened(true)),
      start: () => {
        stamps.length = 0
        recording = true
        requestAnimationFrame(record)
      },
      stop: () => {
        recording = false
        return [...stamps]
      },
    }
  }, [which, hidden])
  return (
    <main style={{ padding: 24 }}>
      <div style={{ height }}>
        {opened && (
          <InvestorHarborGraph
            focus={hubs[which]}
            hidden={hidden}
            onHide={() => undefined}
            onRefocus={() => undefined}
            searched={undefined}
            onClearSearched={() => undefined}
          />
        )}
      </div>
    </main>
  )
}

createRoot(document.getElementById("root")!).render(<Page />)
