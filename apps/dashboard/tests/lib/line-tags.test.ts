import { BrokerCode } from "@workspace/relay"
import { Effect } from "effect"
import { describe, expect, test } from "vitest"

import { lineTag, pushApart } from "@/lib/line-tags"

const apart = (ys: ReadonlyArray<number>, top = 0, bottom = 400) =>
  Effect.runSync(pushApart(ys, { gap: 16, top, bottom }))

describe("pushApart", () => {
  test("leaves tags that don't overlap where they are, in their order", () => {
    expect(apart([200, 40, 120])).toStrictEqual([200, 40, 120])
  })

  test("pushes two overlapping tags apart around where they sit", () => {
    expect(apart([100, 104])).toStrictEqual([94, 110])
  })

  test("spreads a stack of equal tags a gap apart each, keeping their order", () => {
    expect(apart([100, 100, 100])).toStrictEqual([84, 100, 116])
  })

  test("keeps tags inside the axis, pushing a stack at an edge inward", () => {
    expect(apart([396, 399, 400])).toStrictEqual([360, 376, 392])
    expect(apart([0, 2])).toStrictEqual([8, 24])
  })

  test("never lets any two tags overlap, however crowded", () => {
    const ys = apart([50, 52, 51, 300, 305, 299, 301, 120, 121])
    const sorted = [...ys].sort((a, b) => a - b)
    for (let at = 1; at < sorted.length; at++)
      expect((sorted[at] ?? 0) - (sorted[at - 1] ?? 0)).toBeGreaterThanOrEqual(
        16
      )
  })

  test("runs past the bottom when the axis can't hold every tag", () => {
    expect(apart([10, 10, 10], 0, 30)).toStrictEqual([8, 24, 40])
  })
})

describe("lineTag", () => {
  const ak = { broker: BrokerCode.make("AK"), investorType: "F" as const }

  test("reads a line's broker, investor type and signed net, compact", () => {
    expect(Effect.runSync(lineTag(ak, 2_370))).toBe("AK [F] +2.37K")
    expect(
      Effect.runSync(
        lineTag(
          { broker: BrokerCode.make("YP"), investorType: undefined },
          -350
        )
      )
    ).toBe("YP −350")
  })

  test("gives a zero net no sign", () => {
    expect(Effect.runSync(lineTag(ak, 0))).toBe("AK [F] 0")
  })
})
