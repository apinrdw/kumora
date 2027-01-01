import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"

import { CheckFailed } from "./lib/check.mts"
import { stdoutOf } from "./lib/command.mts"
import { checkReleaseTag, judgeTag, wibDate } from "./release-tag.mts"

const today = "20261114"
const tag = (name: string, sha = "c0ffee") => ({ name, sha })
type Tags = ReadonlyArray<ReturnType<typeof tag>>

const refused = <A, R>(judging: Effect.Effect<A, unknown, R>) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(judging)
    assert.instanceOf(error, CheckFailed)
    return error.summary
  })

const refusal = (name: string, earlier: Tags, shippedIn: Tags = []) =>
  refused(judgeTag(tag(name), earlier, shippedIn, today))

layer(NodeServices.layer)("judgeTag", (it) => {
  it.effect("takes a version above Production's, comparing numerically", () =>
    Effect.gen(function* () {
      for (const [name, production] of [
        ["v0.7.91-20261114", "v0.7.90-20261113"],
        ["v0.7.100-20261114", "v0.7.90-20261113"],
        ["v0.10.0-20261114", "v0.9.9-20261113"],
        ["v1.0.0-20261114", "v0.7.90-20261113"],
      ] as const)
        yield* judgeTag(tag(name), [tag(production, "a")], [], today)
      // The first tag of all.
      yield* judgeTag(tag("v0.1.0-20261114"), [], [], today)
    })
  )

  it.effect("refuses a version equal to or below Production's", () =>
    Effect.gen(function* () {
      // Production's is the highest on main, whatever the order git lists.
      const released = [
        tag("v0.7.99-20261101", "z"),
        tag("v0.7.100-20261113", "a"),
        tag("v0.7.98-20261031", "y"),
      ]
      for (const name of [
        "v0.7.100-20261114",
        "v0.7.99-20261114",
        "v0.6.200-20261114",
      ])
        assert.match(
          yield* refusal(name, released),
          /above v0\.7\.100-20261113's/
        )
    })
  )

  it.effect("ignores retired -N tags on main", () => {
    const retired = tag("v0.1.12-20261113-7", "b")
    return judgeTag(
      tag("v0.1.10-20261114"),
      [tag("v0.1.9-20261113", "a"), retired],
      [retired],
      today
    )
  })

  it.effect("refuses a commit another Release shipped, saying what to do", () =>
    Effect.gen(function* () {
      const shipped = tag("v0.1.9-20261113")
      const message = yield* refusal("v0.1.10-20261114", [shipped], [shipped])
      assert.match(message, /v0\.1\.9-20261113 shipped its commit/)
      assert.match(message, /Merge a change into staging and tag that merge/)
    })
  )

  it.effect("takes a Release published again on its own tag", () => {
    const own = tag("v0.1.10-20261113")
    return judgeTag(own, [own], [own], undefined)
  })

  it.effect("refuses a date other than today in WIB when pushed", () =>
    Effect.gen(function* () {
      assert.match(
        yield* refusal("v0.1.10-20261113", []),
        /today in WIB, 20261114/
      )
    })
  )

  it.effect("takes a Release on a tag pushed an earlier day", () =>
    judgeTag(tag("v0.1.10-20261113"), [], [], undefined)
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

// A repo whose Production runs the merge of PR 1, released as v0.7.90, and whose
// `staging` has merged PR 2 since. Its package.json names no version.
const releasedRepo = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "release-tag-" })
  const git = (...args: ReadonlyArray<string>) =>
    stdoutOf("git", args, { cwd: root })
  const commit = Effect.fnUntraced(function* (file: string, text = "x") {
    yield* fs.writeFileString(path.join(root, file), text)
    yield* git("add", "-A")
    yield* git("commit", "-q", "-m", file)
  })
  const mergePr = Effect.fnUntraced(function* (number: number) {
    yield* git("checkout", "-q", "-b", `pr-${number}`)
    yield* commit(`pr-${number}.txt`)
    yield* git("checkout", "-q", "staging")
    yield* git("merge", "-q", "--no-ff", "--no-edit", `pr-${number}`)
  })
  yield* git("init", "-q", "-b", "staging")
  yield* git("config", "user.email", "test@example.com")
  yield* git("config", "user.name", "test")
  yield* git("config", "tag.gpgSign", "false")
  yield* commit("package.json", JSON.stringify({ version: "0.0.0" }))
  yield* mergePr(1)
  yield* git("tag", "v0.7.90-20261113")
  yield* git("update-ref", "refs/remotes/origin/main", "HEAD")
  yield* mergePr(2)
  return { root, git, mergePr }
})

layer(NodeServices.layer)("checkReleaseTag", (it) => {
  it.effect(
    "takes a tag on a merge Production lacks, and gives its commit",
    () =>
      Effect.gen(function* () {
        const { root, git } = yield* releasedRepo
        const head = (yield* git("rev-parse", "HEAD")).trim()
        const name = "v0.7.91-20261114"
        for (const kind of [[], ["-a", "-m", "annotated"]]) {
          yield* git("tag", "-f", ...kind, name)
          assert.strictEqual(yield* checkReleaseTag(root, name, today), head)
        }
      })
  )

  it.effect("refuses a version Production has passed", () =>
    Effect.gen(function* () {
      const { root, git } = yield* releasedRepo
      yield* git("tag", "v0.7.90-20261114")
      assert.match(
        yield* refused(checkReleaseTag(root, "v0.7.90-20261114", today)),
        /above v0\.7\.90-20261113's/
      )
    })
  )

  // Neither moves main, so no build of either would start.
  it.effect.each([
    ["Production runs", "v0.7.90-20261113"],
    ["an earlier merge Production holds", "v0.7.90-20261113^1"],
  ])("refuses a second tag on the commit %s", ([, commit]) =>
    Effect.gen(function* () {
      const { root, git } = yield* releasedRepo
      yield* git("tag", "v0.7.91-20261114", commit)
      assert.match(
        yield* refused(checkReleaseTag(root, "v0.7.91-20261114", today)),
        /v0\.7\.90-20261113 shipped its commit/
      )
    })
  )

  // Once main is there, both would count as shipped, and a rerun of the one
  // released would refuse it for the other.
  it.effect("refuses a second tag on a commit, released or not", () =>
    Effect.gen(function* () {
      const { root, git } = yield* releasedRepo
      yield* git("tag", "v0.7.91-20261114")
      yield* git("tag", "v0.7.92-20261114")
      const message = yield* refused(
        checkReleaseTag(root, "v0.7.92-20261114", today)
      )
      assert.match(message, /v0\.7\.91-20261114 names its commit/)
      assert.match(message, /Publish the Release on that tag/)
    })
  )

  // main would hold v0.7.910 too once the tag's commit is released.
  it.effect(
    "refuses a version below an unreleased tag's under its commit",
    () =>
      Effect.gen(function* () {
        const { root, git, mergePr } = yield* releasedRepo
        yield* git("tag", "v0.7.910-20261114")
        yield* mergePr(3)
        yield* git("tag", "v0.7.92-20261114")
        assert.match(
          yield* refused(checkReleaseTag(root, "v0.7.92-20261114", today)),
          /above v0\.7\.910-20261114's/
        )
      })
  )

  it.effect("judges a released tag as it did before main moved", () =>
    Effect.gen(function* () {
      const { root, git, mergePr } = yield* releasedRepo
      yield* git("tag", "v0.7.91-20261114")
      yield* mergePr(3)
      yield* git("tag", "v0.7.92-20261114")
      yield* checkReleaseTag(root, "v0.7.92-20261114", undefined)
      yield* git("update-ref", "refs/remotes/origin/main", "HEAD")
      yield* checkReleaseTag(root, "v0.7.92-20261114", undefined)
    })
  )

  it.effect(
    "takes the tag Production runs when its Release is published again",
    () =>
      Effect.gen(function* () {
        const { root } = yield* releasedRepo
        yield* checkReleaseTag(root, "v0.7.90-20261113", undefined)
      })
  )

  it.effect("refuses a tag that isn't there", () =>
    Effect.gen(function* () {
      const { root } = yield* releasedRepo
      assert.match(
        yield* refused(checkReleaseTag(root, "v0.7.91-20261114", today)),
        /no such tag/
      )
    })
  )
})
