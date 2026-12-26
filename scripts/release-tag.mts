// Judges a Release tag, v<version>-<YYYYMMDD>, for
// .github/workflows/release.yml. The owner pushes one on a staging commit
// whose Release version it names, then publishes a GitHub Release on it,
// which promotes that commit to Production.
import { Console, Effect, Schema } from "effect"

import { CheckFailed } from "./lib/check.mts"
import { gitLines, stdoutOf } from "./lib/command.mts"
import { changedFiles, mergeParents } from "./lib/merge.mts"

type Version = readonly [number, number, number]

export interface TagRef {
  readonly name: string
  readonly sha: string
}

// Decision: a Release tag names the Release version, kept equal in these files
// (docs/adr/0020-a-release-tag-names-the-release-version-on-a-staging-commit.md)
export const releaseVersionFiles = [
  "package.json",
  "apps/dashboard/package.json",
  "apps/web/package.json",
] as const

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

// `released` holds the tags on main: Production has shipped each of them.
// `versions` is each Release version file's version at the tag's commit.
// `today` is checked only when the tag is pushed; a Release may come later.
export const judgeTag = Effect.fn("judgeTag")(function* (
  tag: TagRef,
  released: ReadonlyArray<TagRef>,
  versions: ReadonlyArray<readonly [file: string, version: string]>,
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
  const show = (version: Version) => version.join(".")

  const release = parse(tag.name)
  if (release === undefined)
    return yield* refuse(
      `${tag.name}: a Release tag is v<version>-<YYYYMMDD>. Candidate tags (-<N>) are retired.`
    )
  if (today !== undefined && release.date !== today)
    return yield* refuse(
      `${tag.name}: its date must be today in WIB, ${today}.`
    )
  const mismatched = versions.filter(
    ([, version]) => version !== show(release.version)
  )
  if (mismatched.length > 0)
    return yield* new CheckFailed({
      summary: `Refusing ${tag.name}: its commit's Release version is not ${show(release.version)}. Bump "version" in every file below on staging, then tag that PR's merge:`,
      findings: mismatched.map(([file, version]) => `${file}: ${version}`),
    })
  const production = released
    .filter((other) => other.name !== tag.name)
    .flatMap((other) => {
      const known = parse(other.name)
      return known === undefined ? [] : [known.version]
    })
    .reduce<Version | undefined>(
      (top, version) =>
        top === undefined || compare(version, top) > 0 ? version : top,
      undefined
    )
  if (production !== undefined && compare(release.version, production) <= 0)
    return yield* refuse(
      `${tag.name}: its version must be above Production's ${show(production)}.`
    )
})

const Package = Schema.fromJsonString(Schema.Struct({ version: Schema.String }))

const manifestAt = Effect.fn("manifestAt")(function* (
  root: string,
  rev: string,
  file: string
) {
  const text = yield* stdoutOf("git", ["show", `${rev}:${file}`], { cwd: root })
  const { version } = yield* Schema.decodeEffect(Package)(text)
  return { text, version }
})

const versionsAt = Effect.fn("versionsAt")(function* (
  root: string,
  rev: string
) {
  return yield* Effect.forEach(releaseVersionFiles, (file) =>
    Effect.map(
      manifestAt(root, rev, file),
      ({ version }) => [file, version] as const
    )
  )
})

// A manifest's top-level version as `vp fmt` lays it out.
const versionLine = /^ {2}"version": "[^"]*"/m

// The Release version files among `changed` that differ between two commits in
// their top-level `version` alone, which no suite reads.
// Decision: a staging commit or a Release bump reuses an earlier pass
// (docs/adr/0028-a-staging-commit-or-a-release-bump-reuses-an-earlier-pass.md)
export const onlyBumped = Effect.fn("onlyBumped")(function* (
  root: string,
  from: string,
  to: string,
  changed: ReadonlyArray<string>
) {
  return yield* Effect.filter(
    releaseVersionFiles.filter((file) => changed.includes(file)),
    Effect.fnUntraced(function* (file) {
      const old = yield* manifestAt(root, from, file)
      const now = yield* manifestAt(root, to, file)
      return (
        old.version !== now.version &&
        old.text.replace(versionLine, "") === now.text.replace(versionLine, "")
      )
    })
  )
})

// The checks on the PR that names the version then cover the files it ships.
// The commit's own CI and e2e are release-ci.mts's to judge.
// Decision: a Release tag's commit merges the PR that raised its version, unchanged
// (docs/adr/0020-a-release-tag-names-the-release-version-on-a-staging-commit.md)
export const judgeBumpMerge = Effect.fn("judgeBumpMerge")(function* (
  root: string,
  sha: string
) {
  const parents = yield* mergeParents(root, sha)
  if (parents === undefined)
    return yield* refuse(
      `${sha}: it is no merge of a PR. Tag the merge of the PR that bumps the Release version.`
    )
  const { before, head } = parents
  const old = new Map(yield* versionsAt(root, before))
  const unchanged = (yield* versionsAt(root, sha)).filter(
    ([file, version]) => old.get(file) === version
  )
  if (unchanged.length > 0)
    return yield* refuse(
      `${sha}: it doesn't bump the Release version. Tag the merge of the PR that does.`
    )
  const unlikeHead = yield* changedFiles(root, head, sha)
  if (unlikeHead.length > 0)
    return yield* new CheckFailed({
      summary: `Refusing ${sha}: staging moved while its PR was open, so that PR's checks ran on other files. Bump the Release version again, and merge that PR before staging moves:`,
      findings: unlikeHead,
    })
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
    yield* tagRefs(root, ["--merged", "origin/main"]),
    yield* versionsAt(root, tag.sha),
    today
  )
  yield* judgeBumpMerge(root, tag.sha)
  yield* Console.log(`${name} names the Release version at ${tag.sha}.`)
  return tag.sha
})

export const checkReleaseVersions = Effect.fn("checkReleaseVersions")(
  function* (root: string) {
    const versions = yield* versionsAt(root, "HEAD")
    if (new Set(versions.map(([, version]) => version)).size > 1)
      return yield* new CheckFailed({
        summary:
          'The Release version differs between its files. Set the same "version" in each:',
        findings: versions.map(([file, version]) => `${file}: ${version}`),
      })
    yield* Console.log(`Release version ${versions[0]?.[1]} in every file.`)
  }
)
