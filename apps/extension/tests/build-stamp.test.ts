// The build's stamp, over throwaway git repos laid out as this one: a commit
// for the extension's sources, then others.
import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { buildStamp } from "../build-stamp.ts"

const git = Effect.fnUntraced(function* (
  cwd: string,
  args: ReadonlyArray<string>
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const code = yield* spawner.exitCode(
    ChildProcess.make("git", args, {
      cwd,
      env: {
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
        GIT_COMMITTER_DATE: "2026-12-30T09:00:00+07:00",
        GIT_CONFIG_GLOBAL: "/dev/null",
      },
      extendEnv: true,
    })
  )
  assert.strictEqual(Number(code), 0, `git ${args.join(" ")}`)
})

const write = Effect.fnUntraced(function* (
  root: string,
  file: string,
  text: string
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const at = path.join(root, file)
  yield* fs.makeDirectory(path.dirname(at), { recursive: true })
  yield* fs.writeFileString(at, text)
})

const commit = Effect.fnUntraced(function* (
  root: string,
  file: string,
  text: string
) {
  yield* write(root, file, text)
  yield* git(root, ["add", "-A"])
  yield* git(root, ["commit", "-q", "-m", file])
})

const tempDirectory = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.makeTempDirectoryScoped({ prefix: "build-stamp-" })
)

// A repo whose sources' last commit isn't its first.
const repo = Effect.gen(function* () {
  const root = yield* tempDirectory
  yield* git(root, ["init", "-q", "-b", "main"])
  yield* commit(root, "README.md", "one")
  yield* commit(root, "apps/extension/manifest.ts", "one")
  return root
})

const cloneOf = Effect.fnUntraced(function* (root: string, depth?: number) {
  const path = yield* Path.Path
  const clone = path.join(yield* tempDirectory, "clone")
  yield* git(root, [
    "clone",
    "-q",
    ...(depth === undefined ? [] : [`--depth=${depth}`]),
    `file://${root}`,
    clone,
  ])
  return clone
})

const UNKNOWN = "commit unknown"

layer(NodeServices.layer)("the build stamp", (it) => {
  it.effect("names the sources' last commit and its date", () =>
    Effect.gen(function* () {
      assert.match(yield* buildStamp(yield* repo), /^[0-9a-f]{10} 2026-12-30$/)
    })
  )

  it.effect("stays when a commit changes nothing the build bundles", () =>
    Effect.gen(function* () {
      const root = yield* repo
      const before = yield* buildStamp(root)
      yield* commit(root, "apps/dashboard/page.ts", "one")
      assert.strictEqual(yield* buildStamp(root), before)
    })
  )

  for (const file of [
    "apps/extension/src/worker/pacer.ts",
    "packages/relay/src/schedule.ts",
    "packages/ui/src/button.tsx",
    "packages/deploy/src/target.ts",
    "pnpm-lock.yaml",
  ])
    it.effect(`changes with a commit to ${file}, and marks an edit to it`, () =>
      Effect.gen(function* () {
        const root = yield* repo
        const before = yield* buildStamp(root)
        yield* commit(root, file, "one")
        const after = yield* buildStamp(root)
        assert.notStrictEqual(after, before)
        yield* write(root, file, "two")
        assert.strictEqual(
          yield* buildStamp(root),
          after.replace(" ", "-dirty ")
        )
      })
    )

  it.effect("marks a new file in the sources, not one elsewhere", () =>
    Effect.gen(function* () {
      const root = yield* repo
      yield* write(root, "notes.txt", "one")
      assert.notInclude(yield* buildStamp(root), "dirty")
      yield* write(root, "packages/relay/src/new.ts", "one")
      assert.include(yield* buildStamp(root), "-dirty ")
    })
  )

  it.effect(
    "is the same in a full clone, and in a shallow one that holds the commit and its parent",
    () =>
      Effect.gen(function* () {
        const root = yield* repo
        yield* commit(root, "apps/extension/manifest.ts", "two")
        const stamp = yield* buildStamp(root)
        assert.strictEqual(yield* buildStamp(yield* cloneOf(root)), stamp)
        assert.strictEqual(yield* buildStamp(yield* cloneOf(root, 2)), stamp)
      })
  )

  // Git shows a shallow clone's oldest commit as adding every file, so a
  // stamp that took it would name a commit the sources didn't come from.
  it.effect("is unknown where a shallow clone's history ends first", () =>
    Effect.gen(function* () {
      const root = yield* repo
      yield* commit(root, "apps/dashboard/page.ts", "one")
      assert.strictEqual(yield* buildStamp(yield* cloneOf(root, 1)), UNKNOWN)
    })
  )

  it.effect("is unknown without a git history", () =>
    Effect.gen(function* () {
      const root = yield* tempDirectory
      assert.strictEqual(yield* buildStamp(root), UNKNOWN)
      yield* git(root, ["init", "-q"])
      assert.strictEqual(yield* buildStamp(root), UNKNOWN)
    })
  )
})
