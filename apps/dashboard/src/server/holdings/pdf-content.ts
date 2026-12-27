// What a PDF page's content draws: its text, in runs, and the straight lines
// of its tables. Every other operator is passed over.
// Plain, called for each operator, ~5,000 a page: a page of AADI's, 4,586 of
// them, took 1.35 ms, its tokens included, and 2.22 ms with an Effect an
// operator (median of 60, Node 26, 2 Dec 2026). The Effect around a page is
// pdf.ts's.
import type { TextDecode } from "./pdf-fonts.ts"
import { isName, isWord, lexer, type Value } from "./pdf-lexer.ts"
import { type Clip, type Glyphs, wordCollector } from "./pdf-words.ts"

// Text drawn at a point, in the page's units as the page is shown: x to the
// right, y up, from one of its corners. One run is one line of one piece of
// text, kerning included. It reaches from `x` to `reach` at least. `spaced`
// text reaches further than its characters say.
export interface TextRun {
  readonly x: number
  readonly y: number
  readonly text: string
  readonly reach: number
  readonly spaced: boolean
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

// A font, as its strings are read: as text, and as glyphs where a page is
// read word by word.
export interface PdfFont {
  readonly decode: TextDecode
  readonly glyphs: Glyphs | undefined
}

// The most one page draws. A real report's has ~450 runs, ~600 lines and
// ~9,000 characters.
// Decision: a report's parse is bounded to fit 40 MiB of the Worker's heap
// (apps/dashboard/docs/adr/0045-a-holdings-parse-fits-a-bounded-heap.md)
export const MAX_RUNS = 10_000
export const MAX_RULES = 20_000
export const MAX_PAGE_TEXT = 200_000

// `q` nested deeper is malformed, and more operands than an operator takes.
const MAX_STATES = 64
const MAX_OPERANDS = 64

// A filled box this thin is a line, as Skia draws them.
const LINE_WIDTH = 2

// The least and most ems a character of text is wide: of a short piece, which
// may be all `i` or all `W`, and of one of LONG_PIECE characters or more.
// Text moved on by a width outside these isn't the same line going on, so it
// starts a run of its own. The real reports' pieces are 0.28 to 0.9 ems a
// character, and the long ones 0.4 to 0.7.
const LONG_PIECE = 10
const SHORT_EMS = { least: 0.19, most: 1.1 }
const LONG_EMS = { least: 0.33, most: 0.9 }

const emsOf = (characters: number) => {
  const { least, most } = characters < LONG_PIECE ? SHORT_EMS : LONG_EMS
  return { least: characters * least, most: characters * most }
}

// A gap of over an em inside one string's array (TJ) is refused. Smaller ones
// that add up to more make the text `spaced`.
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

// Space set between characters and words beyond their widths, and a stretch
// of the widths.
interface Spacing {
  readonly character: number
  readonly word: number
  readonly stretch: number
}
const UNSPACED: Spacing = { character: 0, word: 0, stretch: 0 }

interface GraphicsState {
  readonly current: Matrix
  readonly leading: number
  readonly size: number
  readonly font: PdfFont | undefined
  readonly spacing: Spacing
  readonly clip: Clip | undefined
}

const TOO_MUCH = "A page of the PDF draws more than the reader takes"
const UNKNOWN_TEXT =
  "A page of the PDF sets text in a way the reader doesn't know"

// The box around `points`, none when there are none.
const boxOf = (points: ReadonlyArray<Point>): Clip => {
  const box = {
    left: Infinity,
    right: -Infinity,
    bottom: Infinity,
    top: -Infinity,
  }
  for (const { x, y } of points) {
    box.left = Math.min(box.left, x)
    box.right = Math.max(box.right, x)
    box.bottom = Math.min(box.bottom, y)
    box.top = Math.max(box.top, y)
  }
  return box
}

// What two clipping paths leave, each taken as the box around it.
const bothClips = (first: Clip | undefined, second: Clip): Clip =>
  first === undefined
    ? second
    : {
        left: Math.max(first.left, second.left),
        right: Math.min(first.right, second.right),
        bottom: Math.max(first.bottom, second.bottom),
        top: Math.min(first.top, second.top),
      }

// What `content` draws on a page turned by `rotate` degrees, its text in
// `fonts`, or why it can't be read. Where `measured`, its runs are its words
// (pdf-words.ts), those its clipping paths hide left out, and a thin filled
// path is a line as a thin box is.
export const interpret = (
  content: Uint8Array,
  fonts: ReadonlyMap<string, PdfFont>,
  rotate: number,
  measured = false
): PdfPage | string => {
  const runs: Array<{
    x: number
    y: number
    text: string
    reach: number
    spaced: boolean
  }> = []
  const horizontal: Array<Rule> = []
  const vertical: Array<Rule> = []
  let characters = 0

  // What `q` keeps and `Q` restores.
  let state: GraphicsState = {
    current: TURNS.get(rotate) ?? IDENTITY,
    leading: 0,
    size: 0,
    font: undefined,
    spacing: UNSPACED,
    clip: undefined,
  }
  const states: Array<GraphicsState> = []
  let textMatrix: Matrix = IDENTITY
  let lineMatrix: Matrix = IDENTITY
  // Whether the next text runs on from the last run: shown straight after
  // it, or moved on by about its width.
  let runsOn = false
  // The characters shown since the last move.
  let piece = 0

  // The path being built: its straight segments and its boxes.
  let segments: Array<readonly [Point, Point]> = []
  let boxes: Array<readonly [Point, Point]> = []
  let pen: Point | undefined
  // Whether `W` made the path a clipping one, which it is once painted.
  let clips = false
  const collector = measured ? wordCollector(MAX_RUNS) : undefined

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

  const clipToPath = () => {
    if (!clips) return
    clips = false
    if (!measured) return
    const points = [...segments, ...boxes].flat()
    state = { ...state, clip: bothClips(state.clip, boxOf(points)) }
  }

  // A filled path's parts, each its own run of joined segments, as boxes.
  const filledParts = () => {
    let part: Array<Point> = []
    for (const [index, [from, to]] of segments.entries()) {
      part.push(from, to)
      if (segments[index + 1]?.[0] === to) continue
      const { left, right, bottom, top } = boxOf(part)
      line({ x: left, y: bottom }, { x: right, y: top })
      part = []
    }
  }

  const dropPath = () => {
    clipToPath()
    segments = []
    boxes = []
    pen = undefined
  }

  const paint = (stroked: boolean) => {
    if (stroked) for (const [from, to] of segments) line(from, to)
    else if (measured) filledParts()
    for (const [from, to] of boxes) line(from, to)
    dropPath()
  }

  const moveText = (dx: number, dy: number) => {
    const { least, most } = emsOf(piece)
    runsOn =
      runsOn && dy === 0 && dx >= least * state.size && dx <= most * state.size
    piece = 0
    lineMatrix = then([1, 0, 0, 1, dx, dy], lineMatrix)
    textMatrix = lineMatrix
  }

  const moveTextBy = (operands: ReadonlyArray<Value>) => {
    const [dx = 0, dy = 0] = numbers(operands, 2) ?? []
    moveText(dx, dy)
  }

  // Shows the strings of `parts` word by word, with the gaps between them.
  const showWords = (parts: ReadonlyArray<Value>): string | undefined => {
    const { font, current, size, spacing, clip } = state
    const map = then(textMatrix, current)
    // Only upright text is placed by its widths.
    if (font?.glyphs === undefined || Math.abs(map[1]) > 1e-6)
      return UNKNOWN_TEXT
    const shown = collector?.show(parts, font.glyphs, {
      ...place(map, 0, 0),
      scale: map[0],
      size,
      character: spacing.character,
      word: spacing.word,
      stretch: 1 + spacing.stretch / 100,
      clip,
    })
    if (shown === undefined) return TOO_MUCH
    characters += shown.characters
    textMatrix = then([1, 0, 0, 1, shown.moved, 0], textMatrix)
    return characters > MAX_PAGE_TEXT ? TOO_MUCH : undefined
  }

  // Shows `text`, `gapped` when its array's gaps add up; why not, if it can't.
  const show = (text: Uint8Array, gapped = false): string | undefined => {
    const { font, current, size } = state
    if (font === undefined) return UNKNOWN_TEXT
    const decoded = font.decode(text)
    characters += decoded.length
    if (characters > MAX_PAGE_TEXT) return TOO_MUCH
    const map = then(textMatrix, current)
    let run = runsOn ? runs.at(-1) : undefined
    if (run === undefined) {
      const { x, y } = place(map, 0, 0)
      run = { x, y, text: "", reach: x, spaced: false }
      if (runs.push(run) > MAX_RUNS) return TOO_MUCH
    }
    run.text += decoded
    piece += decoded.length
    run.reach = Math.max(run.reach, place(map, emsOf(piece).least * size, 0).x)
    run.spaced ||= gapped || Object.values(state.spacing).some((by) => by !== 0)
    runsOn = true
    return undefined
  }

  const showArray = (parts: Value | undefined) => {
    if (!Array.isArray(parts)) return UNKNOWN_TEXT
    if (measured) return showWords(parts)
    let gaps = 0
    for (const part of parts as ReadonlyArray<Value>) {
      if (typeof part === "number" && Math.abs(part) <= MAX_GAP)
        gaps += Math.max(0, -part)
      else if (!(part instanceof Uint8Array)) return UNKNOWN_TEXT
      else {
        const refused = show(part, gaps > MAX_GAP)
        if (refused !== undefined) return refused
      }
    }
    return undefined
  }

  const space = (spacing: Partial<Spacing>) => {
    state = { ...state, spacing: { ...state.spacing, ...spacing } }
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
    moveText(0, -state.leading || -state.size)
    runsOn = false
  }

  const setText = (map: Matrix) => {
    textMatrix = lineMatrix = map
    runsOn = false
    piece = 0
  }

  const showLast = (operands: ReadonlyArray<Value>) => {
    const last = operands.at(-1)
    if (!(last instanceof Uint8Array)) return UNKNOWN_TEXT
    return measured ? showWords([last]) : show(last)
  }

  const numberAt = (operands: ReadonlyArray<Value>) => {
    const last = operands.at(-1)
    return typeof last === "number" ? last : 0
  }

  const movePen = (operands: ReadonlyArray<Value>, drawn: boolean) => {
    const [x, y] = numbers(operands, 2) ?? []
    if (x === undefined || y === undefined) return undefined
    const to = place(state.current, x, y)
    if (drawn && pen !== undefined) segments.push([pen, to])
    pen = to
    return undefined
  }

  // What each operator does; why the page can't be read, if it can't.
  const stroke = () => paint(true)
  const fill = () => paint(false)
  // A curve moves the pen somewhere no line of a table starts. Where
  // `measured` it is refused: what a path clips or fills is found by its
  // corners, and a curve reaches past them.
  const curve = () => {
    pen = undefined
    return measured ? "A page of the PDF draws a curve" : undefined
  }
  const clip = () => {
    clips = true
  }
  const OPERATORS: ReadonlyMap<
    string,
    (operands: ReadonlyArray<Value>) => string | undefined | void
  > = new Map<
    string,
    (operands: ReadonlyArray<Value>) => string | undefined | void
  >([
    ["q", () => (states.push(state) > MAX_STATES ? TOO_MUCH : undefined)],
    [
      "Q",
      () => {
        state = states.pop() ?? state
      },
    ],
    [
      "cm",
      (operands) => {
        const map = matrixOf(operands)
        if (map !== undefined)
          state = { ...state, current: then(map, state.current) }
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
        state = {
          ...state,
          font: isName(font) ? fonts.get(font.name) : undefined,
          size: Math.abs(numberAt(operands)),
        }
      },
    ],
    [
      "TL",
      (operands) => {
        state = { ...state, leading: numberAt(operands) }
      },
    ],
    ["Td", (operands) => moveTextBy(operands)],
    [
      "TD",
      (operands) => {
        state = { ...state, leading: -numberAt(operands) }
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
        const [word, character] = operands
        space({
          word: typeof word === "number" ? word : 0,
          character: typeof character === "number" ? character : 0,
        })
        nextLine()
        return showLast(operands)
      },
    ],
    ["Tj", showLast],
    ["Tc", (operands) => space({ character: numberAt(operands) })],
    ["Tw", (operands) => space({ word: numberAt(operands) })],
    ["Tz", (operands) => space({ stretch: numberAt(operands) - 100 })],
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
          place(state.current, x, y),
          place(state.current, x + width, y + height),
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
    ["W", clip],
    ["W*", clip],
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
    if (value.word === "")
      return { runs: collector?.words ?? runs, horizontal, vertical }
    const refused = operate(value.word, operands)
    if (refused !== undefined) return refused
    operands = []
  }
}
