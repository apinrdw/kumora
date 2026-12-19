import { Effect } from "effect"
import { describe, expect, test } from "vitest"

import { LABEL_HEIGHT, layoutAvgLabels } from "@/lib/avg-labels"

// 6 px a character: `BA [D] avg buy 9,000` is 120 px, 128 with its padding,
// and `BA [D] B 9,000` 84 px, 92 with it.
const measure = (text: string) => text.length * 6

// `count` labels a px apart from y 150, all on buy lines at 9,000 and up.
const labels = (count: number, at = (index: number) => 150 + index) =>
  Array.from({ length: count }, (_, index) => {
    const name = `B${String.fromCodePoint(65 + (index % 26))}${index >= 26 ? "X" : ""}`
    const price = `${9 + Math.floor(index / 10)},${String(index % 10).padStart(3, "0")}`
    return {
      y: at(index),
      full: `${name} [D] avg buy ${price}`,
      compact: `${name} [D] B ${price}`,
    }
  })

type Labels = ReturnType<typeof labels>

const layout = (width: number, height: number, given: Labels) =>
  Effect.runSync(layoutAvgLabels({ width, height }, given, measure))

// What is wrong with the layout, if anything: a box outside the pane, a
// text not whole inside its box, a box over another, a label drawn as
// neither its whole nor its compact text, or one neither drawn nor counted
// in the one `+N more`.
const laidOut = (width: number, height: number, given: Labels) => {
  const { shown, more } = layout(width, height, given)
  const boxes = [...shown, ...(more === undefined ? [] : [more])]
  const outside = boxes
    .filter(
      (box) =>
        box.left < 0 ||
        box.right > width ||
        box.y - 17 / 2 < 0 ||
        box.y + 17 / 2 > height ||
        box.right - box.left < measure(box.text) + 8
    )
    .map(({ text }) => `${text} cut`)
  const over = boxes.flatMap((one, at) =>
    boxes
      .slice(at + 1)
      .filter(
        (other) =>
          one.left < other.right &&
          other.left < one.right &&
          Math.abs(one.y - other.y) < 17
      )
      .map((other) => `${other.text} over ${one.text}`)
  )
  const misread = shown
    .filter(
      ({ label, text }) =>
        text !== given[label]?.full && text !== given[label]?.compact
    )
    .map(({ text }) => `${text} misread`)
  const counted =
    new Set(shown.map(({ label }) => label)).size +
    Number(/^\+(\d+) more$/.exec(more?.text ?? "+0 more")?.[1])
  const lost =
    counted === given.length
      ? []
      : [`${counted} of ${given.length} drawn or counted`]
  return { faults: [...outside, ...over, ...misread, ...lost], shown, more }
}

describe("layoutAvgLabels", () => {
  describe.each([
    [150, 300],
    [260, 300],
    [360, 300],
    [1200, 300],
    [1200, 600],
  ])("in a %i × %i pane", (width, height) => {
    test.each([1, 2, 20, 40])(
      "draws %i labels each whole and inside it, none over another",
      (count) => {
        expect(laidOut(width, height, labels(count)).faults).toStrictEqual([])
      }
    )

    test("draws two labels at one price whole, one above the other", () => {
      expect(
        laidOut(
          width,
          height,
          labels(2, () => 200)
        ).faults
      ).toStrictEqual([])
    })
  })

  test("puts one label whole against the pane's right edge, at its line", () => {
    expect(
      layout(
        1200,
        400,
        labels(1, () => 100)
      )
    ).toStrictEqual({
      shown: [
        {
          label: 0,
          text: "BA [D] avg buy 9,000",
          left: 1072,
          right: 1200,
          y: 100,
        },
      ],
      more: undefined,
    })
  })

  test("keeps every label whole while the pane's width holds their columns", () => {
    // 20 need two columns of 300 px, 258 px wide in all.
    const { faults, shown, more } = laidOut(360, 300, labels(20))
    expect(faults).toStrictEqual([])
    expect(shown.every(({ text }) => text.includes(" avg buy "))).toBe(true)
    expect(more).toBeUndefined()
  })

  test("makes every label compact when the whole ones' columns don't fit", () => {
    // 40 need three columns: 388 px whole, 280 px compact.
    const { faults, shown, more } = laidOut(360, 300, labels(40))
    expect(faults).toStrictEqual([])
    expect(shown).toHaveLength(40)
    expect(shown.every(({ text }) => /^\w+ \[D\] B [\d,]+$/.test(text))).toBe(
      true
    )
    expect(more).toBeUndefined()
  })

  test("draws what fits and counts the rest in a +N more when even compact labels don't", () => {
    // One 150 px column of 17 rows of LABEL_HEIGHT: 16 compact labels and
    // the marker.
    const twenty = laidOut(150, 17 * LABEL_HEIGHT, labels(20))
    expect(twenty.faults).toStrictEqual([])
    expect(twenty.shown).toHaveLength(16)
    expect(twenty.more?.text).toBe("+4 more")
    const forty = laidOut(150, 17 * LABEL_HEIGHT, labels(40))
    expect(forty.faults).toStrictEqual([])
    expect(forty.more?.text).toBe("+24 more")
  })

  test("draws nothing in a pane shorter than a label", () => {
    expect(layout(400, 10, labels(3))).toStrictEqual({
      shown: [],
      more: undefined,
    })
  })
})
