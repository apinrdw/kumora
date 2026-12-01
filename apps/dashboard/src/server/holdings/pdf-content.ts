// What a PDF page's content draws: its text, in runs, and the straight lines
// of its tables. Every other operator is passed over.
// Plain, called for each operator: an Effect an operator would cost more than
// the operator does. ~5,000 operators a page.
import { isName, isWord, lexer, type Value } from "./pdf-lexer.ts"

// Text drawn at a point, in the page's units as the page is shown: x to the
// right, y up, from one of its corners. One run is one line of one piece of
// text, kerning included.
export interface TextRun {
  readonly x: number
  readonly y: number
  readonly text: string
}

// A horizontal line at `at` (its y) from x `from` to `to`, or a vertical one
// at `at` (its x) from y `from` to `to`.
export interface Rule {
  readonly at: number
  readonly from: number
  readonly to: number
}

export interface PdfPage {
  readonly runs: ReadonlyArray<TextRun>
  readonly horizontal: ReadonlyArray<Rule>
  readonly vertical: ReadonlyArray<Rule>
}

// A string of a font, as text.
export type TextDecode = (text: Uint8Array) => string

// The most one page draws. A real report's has ~450 runs, ~600 lines and
// ~9,000 characters.
// Decision: a report's parse is bounded to fit 48 MiB of the Worker's heap
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
export const MAX_RUNS = 10_000
export const MAX_RULES = 20_000
export const MAX_PAGE_TEXT = 200_000

// `q` nested deeper is malformed, and more operands than an operator takes.
const MAX_STATES = 64
const MAX_OPERANDS = 64

// A filled box this thin is a line, as Skia draws them.
const LINE_WIDTH = 2

// A gap in a line of text past this many ems of its characters so far starts
// a run of its own: no character is wider than ~1 em, so text this far on is
// another cell's.
const RUN_ON_EMS = 1.2

// Text shown with a gap of over an em inside one string's array (TJ) is
// refused: its parts' places need the font's widths.
const MAX_GAP = 1000

// An affine map, as PDF writes one: a b c d e f.
type Matrix = readonly [number, number, number, number, number, number]
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

// `first`, then `second`.
const then = (first: Matrix, second: Matrix): Matrix => [
  first[0] * second[0] + first[1] * second[2],
  first[0] * second[1] + first[1] * second[3],
  first[2] * second[0] + first[3] * second[2],
  first[2] * second[1] + first[3] * second[3],
  first[4] * second[0] + first[5] * second[2] + second[4],
  first[4] * second[1] + first[5] * second[3] + second[5],
]

const place = (map: Matrix, x: number, y: number) => ({
  x: x * map[0] + y * map[2] + map[4],
  y: x * map[1] + y * map[3] + map[5],
})

type Point = ReturnType<typeof place>

// How a page's content is turned to be shown, by its /Rotate.
const TURNS: ReadonlyMap<number, Matrix> = new Map([
  [0, IDENTITY],
  [90, [0, -1, 1, 0, 0, 0]],
  [180, [-1, 0, 0, -1, 0, 0]],
  [270, [0, 1, -1, 0, 0, 0]],
])

const TOO_MUCH = "A page of the PDF draws more than the reader takes"
const UNKNOWN_TEXT =
  "A page of the PDF sets text in a way the reader doesn't know"

// What `content` draws on a page turned by `rotate` degrees, its fonts'
// strings decoded by `decodes`, or why it can't be read.
export const interpret = (
  content: Uint8Array,
  decodes: ReadonlyMap<string, TextDecode>,
  rotate: number
): PdfPage | string => {
  const runs: Array<{ x: number; y: number; text: string }> = []
  const horizontal: Array<Rule> = []
  const vertical: Array<Rule> = []
  let characters = 0

  const states: Array<Matrix> = []
  let current: Matrix = TURNS.get(rotate) ?? IDENTITY
  let textMatrix: Matrix = IDENTITY
  let lineMatrix: Matrix = IDENTITY
  let leading = 0
  let size = 0
  let decode: TextDecode | undefined
  // Whether the next text runs on from the last run: shown straight after
  // it, or a kerning's width on.
  let runsOn = false

  // The path being built: its straight segments and its boxes.
  let segments: Array<readonly [Point, Point]> = []
  let boxes: Array<readonly [Point, Point]> = []
  let pen: Point | undefined

  const line = (from: Point, to: Point) => {
    const [dx, dy] = [Math.abs(to.x - from.x), Math.abs(to.y - from.y)]
    if (dy <= LINE_WIDTH && dx > LINE_WIDTH)
      horizontal.push({
        at: (from.y + to.y) / 2,
        from: Math.min(from.x, to.x),
        to: Math.max(from.x, to.x),
      })
    else if (dx <= LINE_WIDTH && dy > LINE_WIDTH)
      vertical.push({
        at: (from.x + to.x) / 2,
        from: Math.min(from.y, to.y),
        to: Math.max(from.y, to.y),
      })
  }

  const dropPath = () => {
    segments = []
    boxes = []
    pen = undefined
  }

  const paint = (stroked: boolean) => {
    if (stroked) for (const [from, to] of segments) line(from, to)
    for (const [from, to] of boxes) line(from, to)
    dropPath()
  }

  const moveText = (dx: number, dy: number) => {
    const last = runs.at(-1)
    runsOn =
      runsOn &&
      dy === 0 &&
      dx >= 0 &&
      last !== undefined &&
      dx <= last.text.length * size * RUN_ON_EMS
    lineMatrix = then([1, 0, 0, 1, dx, dy], lineMatrix)
    textMatrix = lineMatrix
  }

  const moveTextBy = (operands: ReadonlyArray<Value>) => {
    const [dx = 0, dy = 0] = numbers(operands, 2) ?? []
    moveText(dx, dy)
  }

  // Shows `text`; why not, if it can't.
  const show = (text: Uint8Array): string | undefined => {
    if (decode === undefined) return UNKNOWN_TEXT
    const decoded = decode(text)
    characters += decoded.length
    if (characters > MAX_PAGE_TEXT) return TOO_MUCH
    const last = runs.at(-1)
    if (runsOn && last !== undefined) last.text += decoded
    else {
      const at = place(then(textMatrix, current), 0, 0)
      if (runs.push({ ...at, text: decoded }) > MAX_RUNS) return TOO_MUCH
    }
    runsOn = true
    return undefined
  }

  const showArray = (parts: Value | undefined) => {
    if (!Array.isArray(parts)) return UNKNOWN_TEXT
    for (const part of parts as ReadonlyArray<Value>) {
      const refused =
        part instanceof Uint8Array
          ? show(part)
          : typeof part === "number" && Math.abs(part) <= MAX_GAP
            ? undefined
            : UNKNOWN_TEXT
      if (refused !== undefined) return refused
    }
    return undefined
  }

  const numbers = (operands: ReadonlyArray<Value>, count: number) => {
    const last = operands.slice(-count)
    return last.length === count &&
      last.every((each): each is number => typeof each === "number")
      ? last
      : undefined
  }

  const matrixOf = (operands: ReadonlyArray<Value>) =>
    numbers(operands, 6) as unknown as Matrix | undefined

  // `T*`, and what `'` and `"` do first.
  const nextLine = () => {
    moveText(0, -leading || -size)
    runsOn = false
  }

  const setText = (map: Matrix) => {
    textMatrix = lineMatrix = map
    runsOn = false
  }

  const showLast = (operands: ReadonlyArray<Value>) => {
    const last = operands.at(-1)
    return last instanceof Uint8Array ? show(last) : UNKNOWN_TEXT
  }

  const numberAt = (operands: ReadonlyArray<Value>) => {
    const last = operands.at(-1)
    return typeof last === "number" ? last : 0
  }

  const movePen = (operands: ReadonlyArray<Value>, drawn: boolean) => {
    const [x, y] = numbers(operands, 2) ?? []
    if (x === undefined || y === undefined) return undefined
    const to = place(current, x, y)
    if (drawn && pen !== undefined) segments.push([pen, to])
    pen = to
    return undefined
  }

  // What each operator does; why the page can't be read, if it can't.
  const stroke = () => paint(true)
  const fill = () => paint(false)
  // A curve moves the pen somewhere no line of a table starts.
  const curve = () => {
    pen = undefined
  }
  const OPERATORS: ReadonlyMap<
    string,
    (operands: ReadonlyArray<Value>) => string | undefined | void
  > = new Map<
    string,
    (operands: ReadonlyArray<Value>) => string | undefined | void
  >([
    ["q", () => (states.push(current) > MAX_STATES ? TOO_MUCH : undefined)],
    [
      "Q",
      () => {
        current = states.pop() ?? current
      },
    ],
    [
      "cm",
      (operands) => {
        const map = matrixOf(operands)
        if (map !== undefined) current = then(map, current)
      },
    ],
    ["BT", () => setText(IDENTITY)],
    [
      "ET",
      () => {
        runsOn = false
      },
    ],
    [
      "Tf",
      (operands) => {
        const font = operands.at(-2)
        decode = isName(font) ? decodes.get(font.name) : undefined
        size = Math.abs(numberAt(operands))
      },
    ],
    [
      "TL",
      (operands) => {
        leading = numberAt(operands)
      },
    ],
    ["Td", (operands) => moveTextBy(operands)],
    [
      "TD",
      (operands) => {
        leading = -numberAt(operands)
        moveTextBy(operands)
      },
    ],
    [
      "Tm",
      (operands) => {
        const map = matrixOf(operands)
        return map === undefined ? UNKNOWN_TEXT : setText(map)
      },
    ],
    ["T*", nextLine],
    [
      "'",
      (operands) => {
        nextLine()
        return showLast(operands)
      },
    ],
    [
      '"',
      (operands) => {
        nextLine()
        return showLast(operands)
      },
    ],
    ["Tj", showLast],
    ["TJ", (operands) => showArray(operands.at(-1))],
    ["m", (operands) => movePen(operands, false)],
    ["l", (operands) => movePen(operands, true)],
    [
      "re",
      (operands) => {
        const box = numbers(operands, 4)
        if (box === undefined) return
        const [x = 0, y = 0, width = 0, height = 0] = box
        boxes.push([
          place(current, x, y),
          place(current, x + width, y + height),
        ])
      },
    ],
    ["c", curve],
    ["v", curve],
    ["y", curve],
    ["S", stroke],
    ["s", stroke],
    ["B", stroke],
    ["B*", stroke],
    ["b", stroke],
    ["b*", stroke],
    ["f", fill],
    ["F", fill],
    ["f*", fill],
    ["n", dropPath],
    // An inline image's bytes aren't tokens.
    ["BI", () => "A page of the PDF holds an inline image"],
  ])

  const drawsTooMuch = () =>
    segments.length > MAX_RULES ||
    boxes.length > MAX_RULES ||
    horizontal.length + vertical.length > MAX_RULES

  // Runs the operator `word` on the operands before it.
  const operate = (word: string, operands: ReadonlyArray<Value>) =>
    OPERATORS.get(word)?.(operands) ?? (drawsTooMuch() ? TOO_MUCH : undefined)

  const tokens = lexer(content)
  let operands: Array<Value> = []
  for (;;) {
    const value = tokens.next()
    if (value === undefined) return "A page of the PDF is malformed"
    if (!isWord(value)) {
      if (operands.push(value) > MAX_OPERANDS) return TOO_MUCH
      continue
    }
    if (value.word === "") return { runs, horizontal, vertical }
    const refused = operate(value.word, operands)
    if (refused !== undefined) return refused
    operands = []
  }
}
