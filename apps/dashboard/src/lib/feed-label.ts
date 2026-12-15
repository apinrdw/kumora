import type { Feed } from "@workspace/relay"

// Each feed's name on the page. The dashboard hides which broker sites back
// its data, so it shows a code in their place; the wire, the stored days and
// the Relay extension keep the real names (spec apinrdw/kumora#971).
export const FEED_LABEL: Record<Feed, string> = {
  Stockbit: "XL",
  Ajaib: "XC",
}
