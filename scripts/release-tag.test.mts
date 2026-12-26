import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"

import { CheckFailed } from "./lib/check.mts"
import { stdoutOf } from "./lib/command.mts"
import {
  judgeTag,
  judgeBumpMerge,
  onlyBumped,
  releaseVersionFiles,
  wibDate,
} from "./release-tag.mts"

const today = "20261114"
const tag = (name: string, sha = "c0ffee") => ({ name, sha })
const at = (version: string) =>
  releaseVersionFiles.map((file) => [file, version] as const)

const refusal = (
  name: string,
  released: ReadonlyArray<{ name: string; sha: string }>,
  versions = at(name.slice(1).split("-")[0] ?? ""),
  day: string | undefined = today
) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(
      judgeTag(tag(name), released, versions, day)
    )
    assert.instanceOf(error, CheckFailed)
    return [error.summary, ...error.findings].join("\n")
  })

layer(NodeServices.layer)("judgeTag", (it) => {
  it.effect("takes a tag naming its commit's Release version", () =>
    judgeTag(tag("v0.1.10-20261114"), [], at("0.1.10"), today)
  )

  it.effect("refuses a tag its commit's Release version doesn't match", () =>
    Effect.gen(function* () {
      const message = yield* refusal(
        "v0.1.10-20261114",
        [],
        [
          ["package.json", "0.1.10"],
          ["apps/dashboard/package.json", "0.1.9"],
          ["apps/web/package.json", "0.1.10"],
        ]
      )
      assert.match(message, /Release version is not 0\.1\.10/)
      assert.match(message, /apps\/dashboard\/package\.json: 0\.1\.9/)
      assert.notMatch(message, /apps\/web/)
    })
  )

  it.effect(
    "refuses a version not above Production's, comparing numerically",
    () =>
      Effect.gen(function* () {
        const released = [
          tag("v0.1.10-20261113", "a"),
          tag("v0.1.9-20261101", "z"),
        ]
        for (const name of ["v0.1.9-20261114", "v0.1.10-20261114"])
          assert.match(
            yield* refusal(name, released),
            /above Production's 0\.1\.10/
          )
        yield* judgeTag(tag("v0.2.0-20261114"), released, at("0.2.0"), today)
      })
  )

  it.effect("ignores retired -N tags on main when finding Production's", () =>
    judgeTag(
      tag("v0.1.10-20261114"),
      [tag("v0.1.9-20261113", "a"), tag("v0.1.12-20261113-7", "b")],
      at("0.1.10"),
      today
    )
  )

  it.effect("refuses a date other than today in WIB when pushed", () =>
    Effect.gen(function* () {
      assert.match(
        yield* refusal("v0.1.10-20261113", []),
        /today in WIB, 20261114/
      )
    })
  )

  it.effect("takes a Release on a tag pushed an earlier day", () =>
    judgeTag(tag("v0.1.10-20261113"), [], at("0.1.10"), undefined)
  )

  it.effect.each([
    "v0.1.10",
    "0.1.10-20261114",
    "v0.1.10-20261114.4669",
    "v0.1.10-20261114-1",
    "v0.1-20261114",
  ])("refuses %s, which is no Release tag", (name) =>
    Effect.gen(function* () {
      assert.match(yield* refusal(name, []), /a Release tag is/)
    })
  )

  it.effect("dates a moment by the WIB calendar", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* wibDate(new Date("2026-11-13T17:30:00Z")),
        "20261114"
      )
      assert.strictEqual(
        yield* wibDate(new Date("2026-11-13T16:30:00Z")),
        "20261113"
      )
    })
  )
})

// A repo whose `staging` merges a PR that commits `files`, with a commit of
// another PR merged in between when `movedBy` names its file.
const mergedPr = Effect.fnUntraced(function* (
  files: Readonly<Record<string, string>>,
  movedBy?: string,
  before = versioned("0.1.9")
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "release-tag-" })
  const git = (...args: ReadonlyArray<string>) =>
    stdoutOf("git", args, { cwd: root })
  const commit = (changed: Readonly<Record<string, string>>) =>
    Effect.gen(function* () {
      for (const [file, text] of Object.entries(changed)) {
        yield* fs.makeDirectory(path.dirname(path.join(root, file)), {
          recursive: true,
        })
        yield* fs.writeFileString(path.join(root, file), text)
      }
      yield* git("add", "-A")
      yield* git("commit", "-q", "-m", "change")
    })
  yield* git("init", "-q", "-b", "staging")
  yield* git("config", "user.email", "test@example.com")
  yield* git("config", "user.name", "test")
  yield* commit(before)
  yield* git("checkout", "-q", "-b", "pr")
  yield* commit(files)
  yield* git("checkout", "-q", "staging")
  if (movedBy !== undefined) yield* commit({ [movedBy]: "x" })
  yield* git("merge", "-q", "--no-ff", "--no-edit", "pr")
  return root
})

const versioned = (version: string) =>
  Object.fromEntries(
    releaseVersionFiles.map((file) => [file, JSON.stringify({ version })])
  )

const bumpRefusal = Effect.fnUntraced(function* (root: string, sha = "HEAD") {
  const error = yield* Effect.flip(judgeBumpMerge(root, sha))
  assert.instanceOf(error, CheckFailed)
  return error
})

layer(NodeServices.layer)("judgeBumpMerge", (it) => {
  it.effect("takes a bump's merge whose files equal its PR head's", () =>
    Effect.gen(function* () {
      yield* judgeBumpMerge(yield* mergedPr(versioned("0.1.10")), "HEAD")
    })
  )

  it.effect("refuses a merge made after staging moved, naming the files", () =>
    Effect.gen(function* () {
      const error = yield* bumpRefusal(
        yield* mergedPr(versioned("0.1.10"), "other-pr.txt")
      )
      assert.match(error.summary, /staging moved/)
      assert.deepStrictEqual(error.findings, ["other-pr.txt"])
    })
  )

  // git quotes such a name unless asked for raw ones.
  it.effect("names a file outside ASCII as it is", () =>
    Effect.gen(function* () {
      const error = yield* bumpRefusal(
        yield* mergedPr(versioned("0.1.10"), "é.txt")
      )
      assert.deepStrictEqual(error.findings, ["é.txt"])
    })
  )

  it.effect("refuses a merge that bumps nothing, like a docs PR's", () =>
    Effect.gen(function* () {
      const error = yield* bumpRefusal(yield* mergedPr({ "docs/a.md": "x" }))
      assert.match(error.summary, /doesn't bump the Release version/)
    })
  )

  it.effect("refuses the bump's own commit, which merges no PR", () =>
    Effect.gen(function* () {
      const error = yield* bumpRefusal(
        yield* mergedPr(versioned("0.1.10")),
        "HEAD^2"
      )
      assert.match(error.summary, /no merge of a PR/)
    })
  )
})

// A manifest as this repo keeps them, whose nested version is a dependency's.
const manifest = (version: string, nested = "1.0.0") =>
  `${JSON.stringify({ name: "app", engine: { version: nested }, version, private: true }, null, 2)}\n`
const manifests = (over: Readonly<Record<string, string>> = {}) => ({
  ...Object.fromEntries(
    releaseVersionFiles.map((file) => [file, manifest("0.1.10")])
  ),
  ...over,
})

layer(NodeServices.layer)("onlyBumped", (it) => {
  // The Release version files whose version alone the PR's merge changes.
  const bumped = (files: Readonly<Record<string, string>>) =>
    Effect.gen(function* () {
      const root = yield* mergedPr(files, undefined, old)
      return yield* onlyBumped(root, "HEAD^1", "HEAD", releaseVersionFiles)
    })
  const old = Object.fromEntries(
    releaseVersionFiles.map((file) => [file, manifest("0.1.9")])
  )

  it.effect("names every file of a Release bump", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* bumped(manifests()), [
        ...releaseVersionFiles,
      ])
    })
  )

  it.effect.each([
    ["another version changes with it", manifest("0.1.10", "2.0.0")],
    ["only another version changes", manifest("0.1.9", "2.0.0")],
    [
      "another line changes with it",
      manifest("0.1.10").replace('"private": true', '"private": false'),
    ],
    ["its layout changes with it", manifest("0.1.10").trimEnd()],
    ["it doesn't change", manifest("0.1.9")],
    [
      "a second top-level version is added",
      manifest("0.1.9").replace(
        '  "private"',
        '  "version": "0.1.10",\n  "private"'
      ),
    ],
  ])("leaves out a file when %s", ([, text]) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* bumped(manifests({ "apps/web/package.json": text })),
        ["package.json", "apps/dashboard/package.json"]
      )
    })
  )
})
