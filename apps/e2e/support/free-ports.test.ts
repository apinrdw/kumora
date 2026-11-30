import { createServer } from "node:net"
import { networkInterfaces } from "node:os"
import { afterEach, describe, expect, it } from "vitest"

import { freePorts, LAST } from "./free-ports"

// A host without IPv6 can't hold a port on it.
const LOOPBACKS = Object.values(networkInterfaces())
  .flatMap((addresses) => addresses ?? [])
  .map(({ address }) => address)
  .filter((address) => address === "127.0.0.1" || address === "::1")

const held: Array<ReturnType<typeof createServer>> = []

const hold = (port: number, host: string) =>
  new Promise<void>((resolve, reject) => {
    const server = createServer()
    held.push(server)
    server.once("error", reject)
    server.listen({ port, host, exclusive: true }, () => resolve())
  })

afterEach(() => {
  for (const server of held.splice(0)) server.close()
})

describe("freePorts", () => {
  it("picks distinct ports below the ones outgoing connections get", () => {
    const ports = freePorts(3).map(Number)
    expect(new Set(ports).size).toBe(3)
    for (const port of ports) {
      expect(port).toBeGreaterThanOrEqual(20_000)
      expect(port).toBeLessThan(32_768)
    }
  })

  it.each(LOOPBACKS)("skips a port taken on %s", async (host) => {
    const [taken] = freePorts(1).map(Number)
    await hold(taken!, host)
    expect(Number(freePorts(1, [], taken)[0])).toBeGreaterThan(taken!)
  })

  it("skips a port that is spoken for but not listened on yet", () => {
    const [taken] = freePorts(1)
    const [next] = freePorts(1, [taken!], Number(taken))
    expect(Number(next)).toBeGreaterThan(Number(taken))
  })

  it("fails when no port from the start is free", () => {
    expect(() => freePorts(2, [], LAST)).toThrow(`no free port from ${LAST}`)
  })
})
