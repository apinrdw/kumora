import { Effect } from "effect"
import { readFileSync, writeFileSync } from "node:fs"
import { investorTidesView } from "../../src/lib/investor-tides.ts"

const out: Record<string, unknown> = {}
for (const [kind, file] of [
  ["daily", process.argv[2]],
  ["monthly", process.argv[3]],
] as const) {
  const read = JSON.parse(readFileSync(file!, "utf8")).l
  out[kind] = {
    read: {
      periods: read.periods,
      period: read.period,
      against: read.against,
      strip: read.strip,
    },
    view: Effect.runSync(investorTidesView(read)),
  }
}
writeFileSync(process.argv[4]!, JSON.stringify(out))
