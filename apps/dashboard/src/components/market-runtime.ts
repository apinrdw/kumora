import { clientLayer } from "@workspace/client"
import { Layer, ManagedRuntime } from "effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"

// The client layer, and the browser's fetch for the market pages' GETs. Apart
// from the client runtime, so a page that asks for none doesn't load it. The
// WebSocket is not here either: use-viewer-socket.ts provides it, and Market
// Summary opens no socket. Builds without I/O, so importing it during SSR is
// safe.
export const marketLayer = Layer.mergeAll(clientLayer, FetchHttpClient.layer)

export const marketRuntime = ManagedRuntime.make(marketLayer)
