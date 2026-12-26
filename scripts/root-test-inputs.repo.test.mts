// A cached root test task must miss when a file one of its tests reads
// changes, so each task's inputs must hold every file its tests read: the test
// itself and the repo modules it imports, the root Vitest config, each repo
// file a test opens by path, and the files a tool it or a module it imports
// spawns reads on its own.
import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"

import { repoRoot } from "./lib/check.mts"
import { stdoutOf } from "./lib/command.mts"
import { turboDryRun } from "./lib/turbo.mts"
import { projectDirs } from "./lib/workspace.mts"

const rootTestTasks = ["test:root", "test:repo"]

const Manifest = Schema.fromJsonString(
  Schema.Struct({ scripts: Schema.Record(Schema.String, Schema.String) })
)
const Listed = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ file: Schema.String }))
)

const repoRead = /path\.resolve\(\s*import\.meta\.dirname,\s*"\.\.\/([^"]+)"/g
const spawned = /"(?:[^"\s]*\/)?(turbo|pnpm|vp)"/g
const vitestRun = /^vitest run (.+)$/
const localImport = /from "(\.\.?\/[^"]+\.m?ts)"/g

// Modules that spawn a tool only in a temporary root they build, so it reads
// none of the repo's files: lint-bans runs `vp lint` in its own package.
const scratchSpawns: Readonly<Record<string, string>> = {
  "scripts/lint-bans.test.mts": "vp",
}

// The files under `target`, or `target` itself when it is a file.
const filesAt = Effect.fnUntraced(function* (root: string, target: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  if ((yield* fs.stat(path.join(root, target))).type !== "Directory")
    return [target]
  const files: Array<string> = []
  for (const file of yield* fs.readDirectory(path.join(root, target), {
    recursive: true,
  })) {
    const full = path.join(root, target, file)
    if ((yield* fs.stat(full)).type === "File")
      files.push(path.relative(root, full))
  }
  return files
})

// A test and every scripts module it imports, directly or not, by repo path.
const importedModules = Effect.fnUntraced(function* (
  root: string,
  test: string
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const modules = new Map<string, string>()
  const pending = [test]
  while (pending.length > 0) {
    const file = pending.pop() as string
    if (modules.has(file)) continue
    const source = yield* fs.readFileString(path.join(root, file))
    modules.set(file, source)
    for (const [, specifier] of source.matchAll(localImport))
      pending.push(path.join(path.dirname(file), specifier as string))
  }
  return modules
})

// The repo files each tool reads without a test naming them.
const toolReads = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* repoRoot
  const dirs = yield* projectDirs
  const manifests = dirs.map((dir) =>
    path.relative(root, path.join(dir, "package.json"))
  )
  // A package's own turbo config, which few have.
  const turboConfigs = yield* Effect.filter(
    dirs.map((dir) => path.relative(root, path.join(dir, "turbo.json"))),
    (file) => fs.exists(path.join(root, file))
  )
  const workspace = ["pnpm-workspace.yaml", ...manifests]
  const reads: Record<string, ReadonlyArray<string>> = {
    turbo: ["turbo.json", ...turboConfigs, "pnpm-lock.yaml", ...workspace],
    pnpm: workspace,
    vp: workspace,
  }
  return reads
})

// The test files a root test task runs, as Vitest lists them for its script.
const testFiles = Effect.fnUntraced(function* (task: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* repoRoot
  const { scripts } = yield* Schema.decodeEffect(Manifest)(
    yield* fs.readFileString(path.join(root, "package.json"))
  )
  const args = vitestRun.exec(scripts[task] ?? "")?.[1]
  assert.isDefined(args, `the ${task} script is a vitest run`)
  const listed = yield* stdoutOf(
    "vp",
    [
      "exec",
      "vitest",
      "list",
      ...(args ?? "").split(/\s+/).map((arg) => arg.replace(/^"(.*)"$/, "$1")),
      "--filesOnly",
      "--json",
    ],
    { cwd: root }
  )
  return (yield* Schema.decodeEffect(Listed)(listed)).map(({ file }) =>
    path.relative(root, file)
  )
})

const taskInputs = Effect.fnUntraced(function* (task: string) {
  const tasks = yield* turboDryRun([task])
  const planned = tasks.find(({ taskId }) => taskId === `//#${task}`)
  assert.isDefined(planned, `turbo plans //#${task}`)
  return new Set(Object.keys(planned?.inputs ?? {}))
})

// Each file the tests read, with the first thing found to read it.
const filesRead = Effect.fnUntraced(function* (tests: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem
  const root = yield* repoRoot
  const tools = yield* toolReads
  const read = new Map<string, string>(
    (yield* fs.readDirectory(root))
      .filter((name) => /^vitest\.config\.[cm]?[jt]s$/.test(name))
      .map((name) => [name, "the root Vitest config"])
  )
  assert.isAbove(read.size, 0, "found the root Vitest config")
  const note = (file: string, why: string) => {
    if (!read.has(file)) read.set(file, why)
  }
  for (const test of tests) {
    const modules = yield* importedModules(root, test)
    for (const [module, source] of modules) {
      note(module, module === test ? "a test" : `imported for ${test}`)
      for (const [, tool] of source.matchAll(spawned))
        if (scratchSpawns[module] !== tool)
          for (const file of tools[tool as string] ?? [])
            note(file, `"${tool}" in ${module}`)
    }
    // A module in scripts/lib resolves `../` from there, so only the test's
    // own reads by path are taken.
    for (const [, target] of (modules.get(test) ?? "").matchAll(repoRead))
      for (const file of yield* filesAt(root, target as string))
        note(file, `opened by ${test}`)
  }
  return read
})

layer(NodeServices.layer)("root test inputs", (it) => {
  it.effect("every root test runs in exactly one root test task", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const tests = (yield* fs.readDirectory(import.meta.dirname, {
        recursive: true,
      }))
        .filter((name) => name.endsWith(".test.mts"))
        .map((name) => `scripts/${name}`)
      const ran = (yield* Effect.forEach(rootTestTasks, testFiles)).flat()
      assert.isAbove(tests.length, 0, "found a root test")
      assert.deepStrictEqual(ran.sort(), tests.sort())
    })
  )

  for (const task of rootTestTasks)
    it.effect(`every file a ${task} test reads is a //#${task} input`, () =>
      Effect.gen(function* () {
        const inputs = yield* taskInputs(task)
        const tests = yield* testFiles(task)
        assert.isAbove(tests.length, 0, `${task} runs a test`)
        const read = yield* filesRead(tests)
        assert.deepStrictEqual(
          [...read]
            .filter(([file]) => !inputs.has(file))
            .map(([file, why]) => `${file} (${why})`)
            .sort(),
          []
        )
      })
    )
})
