// `vp run check` is what a contributor runs locally, and each CI job runs one
// `check:*` script, so local and CI checks are the same work only while
// `check` is exactly the union of the `check:*` scripts and those scripts
// leave out none of the turbo tasks or `scripts/check-*.mts` checks, and
// check-repo.mts none of the checks a script exports.
import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"

import { CHECK_KINDS, turboDryRun } from "./lib/turbo.mts"
import { projectDirs } from "./lib/workspace.mts"
import { repoChecks } from "./repo-checks.mts"

const Manifest = Schema.fromJsonString(
  Schema.Struct({ scripts: Schema.Record(Schema.String, Schema.String) })
)
// A script may set variables for its turbo run, as check:test sets FULL_RUN.
const turboRun = /^(?:\w+=\S+ )*turbo run (.+)$/

const rootScripts = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const { scripts } = yield* Schema.decodeEffect(Manifest)(
    yield* fs.readFileString(
      path.resolve(import.meta.dirname, "../package.json")
    )
  )
  return scripts
})

const commands = (script: string) => script.split("&&").map((c) => c.trim())

// A script's commands, with each `vp run <root script>` replaced by its own.
const expand = (scripts: Record<string, string>, name: string): Array<string> =>
  commands(scripts[name] ?? "").flatMap((command) => {
    const called = /^vp run (\S+)$/.exec(command)?.[1]
    return called !== undefined && called in scripts
      ? expand(scripts, called)
      : [command]
  })

const checkScripts = (scripts: Record<string, string>) =>
  Object.keys(scripts).filter((name) => name.startsWith("check:"))

const turboTasks = (script: string) =>
  commands(script).flatMap((command) =>
    (turboRun.exec(command)?.[1] ?? "").split(/\s+/).filter((t) => t !== "")
  )

layer(NodeServices.layer)("check scripts", (it) => {
  it.effect("vp run check runs exactly the union of the check:* scripts", () =>
    Effect.gen(function* () {
      const scripts = yield* rootScripts
      const parts = checkScripts(scripts)
      assert.deepStrictEqual(parts.sort(), ["check:static", "check:test"])
      assert.deepStrictEqual(
        expand(scripts, "check").sort(),
        parts.flatMap((name) => expand(scripts, name)).sort()
      )
    })
  )

  it.effect("each check:* script starts turbo once", () =>
    Effect.gen(function* () {
      const scripts = yield* rootScripts
      assert.deepStrictEqual(
        checkScripts(scripts).map((name) => [
          name,
          expand(scripts, name).filter((c) => turboRun.test(c)).length,
        ]),
        checkScripts(scripts).map((name) => [name, 1])
      )
    })
  )

  it.effect(
    "check:static runs every scripts/check-*.mts after its turbo run",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem
        const scripts = yield* rootScripts
        const checks = (yield* fs.readDirectory(import.meta.dirname))
          .filter((name) => /^check-[\w-]+\.mts$/.test(name))
          .map((name) => `node scripts/${name}`)
        assert.isAbove(checks.length, 0, "found a scripts/check-*.mts")
        const steps = expand(scripts, "check:static")
        const turbo = steps.findIndex((c) => turboRun.test(c))
        assert.deepStrictEqual(steps.slice(turbo + 1).sort(), checks.sort())
      })
  )

  it.effect("check-repo.mts runs every check a script exports", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const read = (name: string) =>
        fs.readFileString(path.join(import.meta.dirname, name))
      const scripts = (yield* fs.readDirectory(import.meta.dirname)).filter(
        (name) => name.endsWith(".mts") && !name.endsWith(".test.mts")
      )
      const exported = (yield* Effect.forEach(scripts, read))
        .flatMap((source) => [
          ...source.matchAll(/^export const (check[A-Z]\w*)/gm),
        ])
        .map(([, name]) => name)
        // It judges a pushed tag, for release.yml.
        .filter((name) => name !== "checkReleaseTag")
      const ran = [
        ...(yield* read("repo-checks.mts")).matchAll(
          /^ +yield\* (check[A-Z]\w*)\(/gm
        ),
      ].map(([, name]) => name)
      assert.isAbove(exported.length, 0, "found an exported check")
      assert.deepStrictEqual(ran.sort(), exported.sort())
      assert.lengthOf(Object.keys(repoChecks), ran.length)
    })
  )

  it.effect(
    "check:static lints, formats and checks types in one root vp check",
    () =>
      Effect.gen(function* () {
        const scripts = yield* rootScripts
        const tasks = yield* turboDryRun(
          turboTasks(scripts["check:static"] ?? "")
        )
        assert.deepStrictEqual(
          tasks
            .filter(({ command }) =>
              /^(vp (check|lint|fmt)|tsc)\b/.test(command)
            )
            .map(({ taskId, command }) => [taskId, command]),
          [["//#vp-check", "vp check --deny-warnings"]]
        )
      })
  )

  it.effect("no package has its own lint, format or typecheck script", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = path.resolve(import.meta.dirname, "..")
      const manifests = (yield* projectDirs).map((dir) =>
        path.relative(root, path.join(dir, "package.json"))
      )
      assert.isAbove(manifests.length, 1, "found the package manifests")
      const found = yield* Effect.forEach(manifests, (file) =>
        Effect.gen(function* () {
          const { scripts } = yield* Schema.decodeEffect(Manifest)(
            yield* fs.readFileString(path.join(root, file))
          )
          return Object.keys(scripts)
            .filter((name) => /^(typecheck|lint|format)(:|$)/.test(name))
            .map((name) => `${file} "${name}"`)
        })
      )
      assert.deepStrictEqual(found.flat(), [])
    })
  )

  it.effect(
    "check:static and check:test split every check task between them",
    () =>
      Effect.gen(function* () {
        const scripts = yield* rootScripts
        const ids = (tasks: ReadonlyArray<{ taskId: string }>) =>
          new Set(tasks.map(({ taskId }) => taskId))
        const wanted = yield* turboDryRun(CHECK_KINDS)
        const staticTasks = yield* turboDryRun(
          turboTasks(scripts["check:static"] ?? "")
        )
        const testTasks = yield* turboDryRun(
          turboTasks(scripts["check:test"] ?? "")
        )
        const isUnitTest = (task: { task: string; package: string }) =>
          task.task === "test" && task.package !== "//"

        assert.isTrue(wanted.some(isUnitTest), "turbo plans a package test")
        assert.deepStrictEqual(
          [...ids(wanted)]
            .filter(
              (id) => !ids(staticTasks).has(id) && !ids(testTasks).has(id)
            )
            .sort(),
          []
        )
        assert.deepStrictEqual(
          [...ids(wanted.filter(isUnitTest))].sort(),
          [...ids(testTasks.filter(isUnitTest))].sort()
        )
        assert.deepStrictEqual(
          staticTasks.filter(isUnitTest).map(({ taskId }) => taskId),
          []
        )
        assert.deepStrictEqual(
          testTasks
            .filter(({ package: pkg }) => pkg === "//")
            .map(({ taskId }) => taskId),
          []
        )
      })
  )
})
