import { describe, expect, it } from "vitest"

import { recording } from "./video"

const FILES = [
  "account.spec.ts",
  "sign-in.spec.ts",
  "stocks-broker-inventory.spec.ts",
  "stocks-holdings.spec.ts",
  "market-ocean.spec.ts",
  "market-ocean-watchlist.spec.ts",
  "relay-load.spec.ts",
  "cold-day.spec.ts",
  "investor-tides.spec.ts",
  "investor-harbor.spec.ts",
  "repaint-bench.spec.ts",
  "accounts.setup.ts",
]

describe("recording", () => {
  it("records nothing while the switch is unset or empty", () => {
    const none = {
      chromium: [],
      brokerInventory: false,
      tradingDay: false,
      coldDay: false,
      investorTides: false,
      investorHarbor: false,
    }
    expect(recording(undefined, FILES)).toEqual(none)
    expect(recording("", FILES)).toEqual(none)
  })

  it("records only the picked chromium spec", () => {
    expect(recording("account.spec.ts", FILES)).toEqual({
      chromium: ["account.spec.ts"],
      brokerInventory: false,
      tradingDay: false,
      coldDay: false,
      investorTides: false,
      investorHarbor: false,
    })
  })

  it("records the broker-inventory project, not chromium, when its spec is picked", () => {
    expect(recording("stocks-broker-inventory.spec.ts", FILES)).toEqual({
      chromium: [],
      brokerInventory: true,
      tradingDay: false,
      coldDay: false,
      investorTides: false,
      investorHarbor: false,
    })
  })

  it("reads a spec as the evidence command takes it: a name or a path ending in one", () => {
    for (const typed of [
      "apps/e2e/tests/account.spec.ts",
      "tests/account.spec.ts",
      "/home/me/kumora/apps/e2e/tests/account.spec.ts",
    ])
      expect(recording(typed, FILES).chromium).toEqual(["account.spec.ts"])
  })

  it("records the whole trading-day project when one of its specs is picked", () => {
    expect(recording("market-ocean-watchlist.spec.ts", FILES)).toEqual({
      chromium: [],
      brokerInventory: false,
      tradingDay: true,
      coldDay: false,
      investorTides: false,
      investorHarbor: false,
    })
  })

  it("records the cold-day project, not chromium, when its spec is picked", () => {
    expect(recording("cold-day.spec.ts,account.spec.ts", FILES)).toEqual({
      chromium: ["account.spec.ts"],
      brokerInventory: false,
      tradingDay: false,
      coldDay: true,
      investorTides: false,
      investorHarbor: false,
    })
  })

  it("records the investor-tides project, not chromium, when its spec is picked", () => {
    expect(recording("investor-tides.spec.ts", FILES)).toEqual({
      chromium: [],
      brokerInventory: false,
      tradingDay: false,
      coldDay: false,
      investorTides: true,
      investorHarbor: false,
    })
  })

  it("records the investor-harbor project, not chromium, when its spec is picked", () => {
    expect(recording("investor-harbor.spec.ts", FILES)).toEqual({
      chromium: [],
      brokerInventory: false,
      tradingDay: false,
      coldDay: false,
      investorTides: false,
      investorHarbor: true,
    })
  })

  it("never records the relay-load spec", () => {
    expect(recording("relay-load.spec.ts,account.spec.ts", FILES)).toEqual({
      chromium: ["account.spec.ts"],
      brokerInventory: false,
      tradingDay: false,
      coldDay: false,
      investorTides: false,
      investorHarbor: false,
    })
  })

  it("never records the repaint bench", () => {
    expect(recording("repaint-bench.spec.ts,account.spec.ts", FILES)).toEqual({
      chromium: ["account.spec.ts"],
      brokerInventory: false,
      tradingDay: false,
      coldDay: false,
      investorTides: false,
      investorHarbor: false,
    })
  })

  it("takes several picked specs, comma-separated", () => {
    expect(
      recording("sign-in.spec.ts,market-ocean.spec.ts,account.spec.ts", FILES)
    ).toEqual({
      chromium: ["account.spec.ts", "sign-in.spec.ts"],
      brokerInventory: false,
      tradingDay: true,
      coldDay: false,
      investorTides: false,
      investorHarbor: false,
    })
  })

  it("fails on a value that names no spec file", () => {
    expect(() => recording("on", FILES)).toThrow(/E2E_VIDEO="on"/)
    expect(() => recording("account.spec.ts,gone.spec.ts", FILES)).toThrow(
      /gone\.spec\.ts/
    )
    // Part of a name is not the name.
    expect(() => recording("ount.spec.ts", FILES)).toThrow(/ount\.spec\.ts/)
    // Nor is a longer name that ends in it, without a folder between.
    expect(() => recording("my-account.spec.ts", FILES)).toThrow(
      /my-account\.spec\.ts/
    )
    expect(() => recording("accounts.setup.ts", FILES)).toThrow(
      /accounts\.setup\.ts/
    )
  })
})
