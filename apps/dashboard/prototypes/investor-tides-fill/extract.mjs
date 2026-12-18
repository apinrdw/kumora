// Pulls the Investor Tides loader data out of a saved, signed-in page.
// Usage: node extract.mjs PAGE.html OUT.json
import { readFileSync, writeFileSync } from "node:fs"

const html = readFileSync(process.argv[2], "utf8")
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(
  (m) => m[1]
)
globalThis.self = globalThis
globalThis.document = { currentScript: { remove() {} } }
globalThis.$_TSR = { h() {}, e() {}, c() {} }
globalThis.$R = { tsr: [] }
new Function("$R", scripts[1])(globalThis.$R)
const match = globalThis.$_TSR.router.matches.find((each) =>
  each.i.includes("investor-tides")
)
writeFileSync(process.argv[3], JSON.stringify(match))
