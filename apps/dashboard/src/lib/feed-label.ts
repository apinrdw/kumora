import type { Feed } from "@workspace/relay"

// Each feed's name on the page. The dashboard doesn't name the broker sites
// behind its data, so it shows a letter in their place; the wire, the recorded
// days and the Relay extension keep the real names (spec apinrdw/kumora#971).
export const FEED_LABEL = {
  Stockbit: "S",
  Ajaib: "A",
} as const satisfies Record<Feed, string>
