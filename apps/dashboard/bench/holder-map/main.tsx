// The Holder map bench's page: the real graph, worker and styles on a
// synthetic hub (hub.ts), and a recorder of its frames. The bench,
// apps/e2e/bench/holder-map.bench.ts, drives it.
import { useEffect, useState } from "react"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"

import "@/styles.css"
import { HolderMapGraph } from "@/components/holder-map/holder-map-graph"

import type { Filter } from "@/lib/holder-map-filters"

import { hub } from "./hub"

// A frame's stamp, and whether the next picture was still laid out in it.
interface Stamp {
  readonly at: number
  readonly busy: boolean
}

const stamps: Array<Stamp> = []
const NONE: ReadonlySet<Filter> = new Set()
const OFF_LIST: ReadonlySet<Filter> = new Set(["off list"])

let recording = false
const busy = () => document.querySelector("svg[aria-busy]") !== null

const record = (at: number) => {
  if (!recording) return
  stamps.push({ at, busy: busy() })
  requestAnimationFrame(record)
}

interface HolderMapBench {
  readonly refocus: () => void
  readonly toggleOffList: () => void
  readonly start: () => void
  readonly stop: () => ReadonlyArray<Stamp>
}

declare global {
  interface Window {
    holderMapBench?: HolderMapBench
  }
}

const size = Number(new URLSearchParams(location.search).get("nodes") ?? 200)
// The graphs are made once: a click or a toggle makes none in the app either.
const hubs = [hub(size, 0), hub(size, 1)] as const

function Page() {
  const [which, setWhich] = useState<0 | 1>(0)
  const [offList, setOffList] = useState(true)
  useEffect(() => {
    window.holderMapBench = {
      refocus: () => flushSync(() => setWhich(which === 0 ? 1 : 0)),
      toggleOffList: () => flushSync(() => setOffList(!offList)),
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
  }, [which, offList])
  return (
    <main style={{ padding: 24 }}>
      {/* 480 px, as the frame was when apinrdw/kumora#777 was measured. */}
      <div style={{ height: "30rem" }}>
        <HolderMapGraph
          focus={hubs[which]}
          hidden={offList ? NONE : OFF_LIST}
          onHide={() => undefined}
          onRefocus={() => undefined}
          searched={undefined}
          onClearSearched={() => undefined}
        />
      </div>
    </main>
  )
}

createRoot(document.getElementById("root")!).render(<Page />)
