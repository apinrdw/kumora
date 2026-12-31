// What a build was made from, for its manifest and Copy diagnostics: the last
// commit that touched what the build reads, and that commit's date.
// Decision: a build names the last commit of its sources, and turbo never replays one
// (docs/adr/0033-an-extension-build-names-the-last-commit-of-its-sources.md)
import { Effect, Option, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

// The extension, the workspace packages it depends on (package.json), and the
// lockfile, all that an update of an outside package changes.
const SOURCES = [
  "apps/extension",
  "packages/relay",
  "packages/ui",
  "packages/deploy",
  "pnpm-lock.yaml",
]

// Git's own short hash grows with the clone's number of objects.
const HASH_LENGTH = 10

const UNKNOWN = "commit unknown"

// A git command's output, or none when it fails or there is no git.
const git = Effect.fnUntraced(
  function* (root: string, args: ReadonlyArray<string>) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const handle = yield* spawner.spawn(
      ChildProcess.make("git", args, { cwd: root })
    )
    const [text, , code] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(handle.stdout)),
        Stream.runDrain(handle.stderr),
        handle.exitCode,
      ],
      { concurrency: "unbounded" }
    )
    return Number(code) === 0 ? Option.some(text.trim()) : Option.none<string>()
  },
  Effect.scoped,
  Effect.orElseSucceed(() => Option.none<string>())
)

// The stamp of a build of the checkout at `root`: `<hash> <date>`, the hash
// ending in `-dirty` when a source differs from that commit's, or `commit
// unknown` when the checkout can't tell, as in a shallow clone.
export const buildStamp = Effect.fnUntraced(function* (root: string) {
  const last = yield* git(root, [
    "log",
    "-1",
    "--format=%H %cs %P",
    "--",
    ...SOURCES,
  ])
  const shallow = yield* git(root, ["rev-parse", "--is-shallow-repository"])
  const changes = yield* git(root, [
    "status",
    "--porcelain",
    "--untracked-files=normal",
    "--",
    ...SOURCES,
  ])
  if (Option.isNone(last) || Option.isNone(shallow) || Option.isNone(changes))
    return UNKNOWN
  const [hash = "", date, parent] = last.value.split(" ")
  // A shallow clone's oldest commit has no parent there and seems to add
  // every file, so it may not be the commit that touched the sources.
  if (hash === "" || (shallow.value === "true" && parent === undefined))
    return UNKNOWN
  const dirty = changes.value === "" ? "" : "-dirty"
  return `${hash.slice(0, HASH_LENGTH)}${dirty} ${date}`
})
