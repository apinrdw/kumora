// Judges a Release tag, v<version>-<YYYYMMDD>, for
// .github/workflows/release.yml. The owner pushes one on a staging commit,
// which gives that commit its Release version, then publishes a GitHub Release
// on it, which promotes the commit to Production.
// Decision: a Release tag names the Release version on a staging commit
// (docs/adr/0020-a-release-tag-names-the-release-version-on-a-staging-commit.md)
import { Console, Effect } from "effect"

import { CheckFailed } from "./lib/check.mts"
import { gitLines } from "./lib/command.mts"

type Version = readonly [number, number, number]

export interface TagRef {
  readonly name: string
  readonly sha: string
}

const shape = /^v(\d+)\.(\d+)\.(\d+)-(\d{8})$/

export const wibDate = Effect.fnUntraced(function* (now: Date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(now)
    .replaceAll("-", "")
})

const refuse = (summary: string) =>
  Effect.fail(new CheckFailed({ summary: `Refusing ${summary}`, findings: [] }))

// `earlier` holds the tags on main, which Production has shipped, and those at
// or under the tag's commit, which main will hold once it is released. Judged by
// both, a Release whose run is run again gets the verdict it got before.
// `shippedIn` holds those on main whose commit is the tag's or came after it. A
// second tag there moves main nowhere, so its Release would start no build.
// `today` is checked only when the tag is pushed; a Release may come later.
export const judgeTag = Effect.fn("judgeTag")(function* (
  tag: TagRef,
  earlier: ReadonlyArray<TagRef>,
  shippedIn: ReadonlyArray<TagRef>,
  today: string | undefined
) {
  const parse = (name: string) => {
    const match = shape.exec(name)
    if (match === null) return undefined
    const [, major, minor, patch, date = ""] = match
    const version: Version = [Number(major), Number(minor), Number(patch)]
    return { version, date }
  }

  const compare = (a: Version, b: Version) =>
    a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

  const release = parse(tag.name)
  if (release === undefined)
    return yield* refuse(
      `${tag.name}: a Release tag is v<version>-<YYYYMMDD>. Candidate tags (-<N>) are retired.`
    )
  if (today !== undefined && release.date !== today)
    return yield* refuse(
      `${tag.name}: its date must be today in WIB, ${today}.`
    )
  const others = (tags: ReadonlyArray<TagRef>) =>
    tags.flatMap(({ name, sha }) => {
      const known = name === tag.name ? undefined : parse(name)
      return known === undefined ? [] : [{ name, sha, version: known.version }]
    })
  const [shipped] = others(shippedIn)
  if (shipped !== undefined)
    return yield* refuse(
      `${tag.name}: ${shipped.name} shipped its commit ${tag.sha} already. Merge a change into staging and tag that merge.`
    )
  const before = others(earlier)
  const twin = before.find(({ sha }) => sha === tag.sha)
  if (twin !== undefined)
    return yield* refuse(
      `${tag.name}: ${twin.name} names its commit ${tag.sha} already. Publish the Release on that tag, or delete it and push this one again.`
    )
  const highest = before.reduce<(typeof before)[number] | undefined>(
    (top, other) =>
      top === undefined || compare(other.version, top.version) > 0
        ? other
        : top,
    undefined
  )
  if (highest !== undefined && compare(release.version, highest.version) <= 0)
    return yield* refuse(
      `${tag.name}: its version must be above ${highest.name}'s, the highest on main or under its commit.`
    )
})

const tagRefs = Effect.fn("tagRefs")(function* (
  root: string,
  extra: ReadonlyArray<string>
) {
  return (yield* gitLines(root, [
    "for-each-ref",
    ...extra,
    "refs/tags",
    "--format=%(refname:short) %(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)",
  ])).map((line): TagRef => {
    const [name = "", sha = ""] = line.split(" ")
    return { name, sha }
  })
})

// A pushed tag is dated today; a Release on it is judged without the date.
export const checkReleaseTag = Effect.fn("checkReleaseTag")(function* (
  root: string,
  name: string,
  today: string | undefined
) {
  const tag = (yield* tagRefs(root, [])).find((ref) => ref.name === name)
  if (tag === undefined) return yield* refuse(`${name}: no such tag.`)
  yield* judgeTag(
    tag,
    yield* tagRefs(root, ["--merged", "origin/main", "--merged", tag.sha]),
    yield* tagRefs(root, ["--merged", "origin/main", "--contains", tag.sha]),
    today
  )
  yield* Console.log(`${name} names the Release version of ${tag.sha}.`)
  return tag.sha
})
