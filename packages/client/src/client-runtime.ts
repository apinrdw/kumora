import { ManagedRuntime } from "effect"

import { FrameScheduler } from "./frame-scheduler.ts"

// Every page loads this layer, so a service that only some pages need goes
// in a runtime of theirs, as the dashboard's market runtime. Builds without
// I/O, so importing it during SSR is safe.
export const clientLayer = FrameScheduler.layer

export const clientRuntime = ManagedRuntime.make(clientLayer)
