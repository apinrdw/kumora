// npm runs a package.json script under sh, which has no pipefail: when the
// command that feeds a pipe fails, the script goes on with empty input. So only
// printf and echo may feed one. This is no shell parser: where it can't tell, it
// refuses the script, and the way out is a script file.
import { NodeServices } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"

import { repoRoot } from "./lib/check.mts"
import { projectDirs } from "./lib/workspace.mts"

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  })
)

const separator = /&&|\|\||;|\n|(?<![<>])&/
// The one definition of the commands that may feed a pipe; CODING_STANDARDS.md
// ("Shell in package scripts") points here. The quotes must pair up, or the
// separator before the stage was text inside a quote, and a parenthesis or a
// backtick may hold a command of its own.
const safeStage =
  /^\s*(?:printf|echo)(?=\s|$)(?:'[^'()`]*'|"[^"()`]*"|[^'"()`])*$/
// An escaped separator or quote is text, which the two above don't know.
const escape = /\\\W/

// The parts of a script whose pipe hides a failure.
const hidingPipes = (script: string) => {
  if (script.includes("|") && escape.test(script)) return [script]
  return script
    .split(separator)
    .filter(
      (part) =>
        !part
          .split("|")
          .slice(0, -1)
          .every((s) => safeStage.test(s))
    )
    .map((part) => part.trim())
}

describe("hidingPipes", () => {
  it.each([
    "infisical export | wrangler x",
    "printf x | false | cat",
    "a && b | c; d",
    "printf x\ninfisical export | b",
    "echo ready & infisical export | b",
    "a 2>&1 | cat",
    "printf-json x | b",
    "echo-cli | b",
    `out="$(infisical export | cat)" && printf '%s\\n' "$out" | b`,
    "out=`infisical export | cat` && b",
    'out="`infisical export --env="$ENV" | cat`" && b',
    `out="$(printf ')' && infisical export | wrangler x)"`,
    // A pipe inside the argument of a printf.
    'printf "$(infisical export | cat)"',
    // A separator that is text: `a` feeds each of these pipes.
    'a "x; echo y" | b',
    "a $(x; echo y) | b",
    "a \\; echo x | b",
    "a \\|| b",
    "a >&echo | b",
  ])("reports %j", (script) => {
    assert.isNotEmpty(hidingPipes(script))
  })

  it.each([
    "a || b",
    "a && b",
    "echo x | cat",
    "echo x 2>&1 | cat",
    `out=$(a) && printf '%s\\n' "$out" | b`,
  ])("accepts %j", (script) => {
    assert.isEmpty(hidingPipes(script))
  })
})

it.effect("no pipe hides the failure of the command that feeds it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* repoRoot
    const found = yield* Effect.forEach(yield* projectDirs, (dir) =>
      Effect.gen(function* () {
        const file = path.join(dir, "package.json")
        const { scripts = {} } = yield* Schema.decodeEffect(Manifest)(
          yield* fs.readFileString(file)
        )
        return Object.entries(scripts).flatMap(([name, script]) =>
          hidingPipes(script).map(
            (part) => `${path.relative(root, file)} "${name}": ${part}`
          )
        )
      })
    )
    assert.deepStrictEqual(
      found.flat(),
      [],
      `Capture the output first, out=$(producer) && printf '%s\\n' "$out" | consumer, or move the command to a script file`
    )
  }).pipe(Effect.provide(NodeServices.layer))
)
