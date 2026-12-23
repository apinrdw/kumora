// The two adjustment factors an admin can apply to a held corporate action
// (spec apinrdw/kumora#1113, "Factor rules"), from worked examples of IDX's
// own previous closes.
import { assert, describe, it } from "@effect/vitest"
import { Option } from "effect"

import { closeFactor, termsFactor } from "@/server/corporate-actions/factor"

const near = (factor: Option.Option<number>) =>
  Option.map(factor, (value) => Math.round(value * 1e6) / 1e6)

describe("the factor from Stockbit's terms", () => {
  it("is a split's old shares over its new, whatever the cum close", () => {
    assert.deepStrictEqual(
      termsFactor({ kind: "split", oldShares: 1, newShares: 5 }, Option.none()),
      Option.some(0.2)
    )
  })

  it("is above 1 for a reverse split", () => {
    assert.deepStrictEqual(
      termsFactor(
        { kind: "reverse_split", oldShares: 3, newShares: 2 },
        Option.none()
      ),
      Option.some(1.5)
    )
  })

  // BMAS 655:104 at 350 over a cum close of 428: TERP 417.312253.
  it("is TERP over the cum close for an in-the-money rights issue", () => {
    assert.deepStrictEqual(
      near(
        termsFactor(
          {
            kind: "rights_issue",
            oldShares: 655,
            newShares: 104,
            exercisePrice: 350,
          },
          Option.some(428)
        )
      ),
      Option.some(0.975029)
    )
  })

  // BAJA's exercise price of 500 over a cum close of 334.
  it("is 1 for a rights issue at or above the cum close", () => {
    const rights = {
      kind: "rights_issue",
      oldShares: 2,
      newShares: 1,
      exercisePrice: 500,
    } as const
    assert.deepStrictEqual(
      termsFactor(rights, Option.some(334)),
      Option.some(1)
    )
    assert.deepStrictEqual(
      termsFactor(rights, Option.some(500)),
      Option.some(1)
    )
  })

  it("is none for a rights issue with no cum close", () => {
    assert.deepStrictEqual(
      termsFactor(
        {
          kind: "rights_issue",
          oldShares: 9,
          newShares: 1,
          exercisePrice: 100,
        },
        Option.none()
      ),
      Option.none()
    )
  })
})

describe("the close-derived factor", () => {
  // RMKE 1:5, ex 2026-07-17: IDX's previous close was 496 for 2,480.
  it("is the previous close on the ex-date over the cum close", () => {
    assert.deepStrictEqual(
      closeFactor(Option.some(496), Option.some(2_480)),
      Option.some(0.2)
    )
  })

  it("is none without either close", () => {
    assert.deepStrictEqual(
      closeFactor(Option.none(), Option.some(2_480)),
      Option.none()
    )
    assert.deepStrictEqual(
      closeFactor(Option.some(496), Option.none()),
      Option.none()
    )
  })
})
