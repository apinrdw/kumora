import { execFileSync } from "node:child_process"

// Below 32768, where Linux starts the ports it gives outgoing connections: one
// took a picked port before the dev server bound it, so no test of that CI job
// ran (PR #808). Above the dev servers' default ports.
const FIRST = 20_000
export const LAST = 32_767

// Binds each port on both loopback addresses, which Alchemy's own check binds
// too, and holds the ones it picks until it has them all. A host with no IPv6 can't
// have a port taken on it.
const PICK = `
const net = require("node:net")
const [count, start, ...taken] = process.argv.slice(1).map(Number)
const free = (port, host) =>
  new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once("error", (error) => {
      if (error.code === "EADDRINUSE" || error.code === "EACCES") resolve(false)
      else if (error.code === "EADDRNOTAVAIL" || error.code === "EAFNOSUPPORT") resolve(true)
      else reject(error)
    })
    server.listen({ port, host, exclusive: true }, () => {
      server.unref()
      resolve(true)
    })
  })
const pick = async () => {
  const ports = []
  for (let port = start; ports.length < count && port <= ${LAST}; port++)
    if (!taken.includes(port) && (await free(port, "127.0.0.1")) && (await free(port, "::1")))
      ports.push(port)
  if (ports.length < count) throw new Error("no free port from " + start)
  process.stdout.write(ports.join(" "))
}
pick()
`

// In the lower half, so a search always has room above it.
const randomStart = () =>
  FIRST + Math.floor(Math.random() * ((LAST - FIRST) / 2))

/**
 * The first `count` free ports from `start` up, none of them in `taken`. Found in a child process:
 * listening is asynchronous, and every module that builds a test URL needs
 * the ports while it loads. The start is random, so two runs that pick at once
 * rarely pick the same.
 */
export const freePorts = (
  count: number,
  taken: ReadonlyArray<string> = [],
  start = randomStart()
): ReadonlyArray<string> =>
  execFileSync(
    process.execPath,
    ["-e", PICK, "--", String(count), String(start), ...taken],
    { encoding: "utf8" }
  ).split(" ")
