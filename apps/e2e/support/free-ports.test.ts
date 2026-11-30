import { createServer } from "node:net"
import { afterEach, describe, expect, it } from "vitest"

import { freePorts } from "./free-ports"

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

  it.each(["127.0.0.1", "::1"])("skips a port taken on %s", async (host) => {
    const [taken] = freePorts(1).map(Number)
    await hold(taken!, host)
    expect(Number(freePorts(1, taken)[0])).toBeGreaterThan(taken!)
  })

  it("fails when no port from the start is free", () => {
    expect(() => freePorts(2, 32_767)).toThrow("no free port from 32767")
  })
})
