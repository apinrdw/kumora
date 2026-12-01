// Enforces the catalog Decision in pnpm-workspace.yaml, then the
// rules of ADR-0026 and ADR-0021's rule on the lockfile's pnpm.
import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import { parse } from "yaml"

import { stdoutOf } from "./lib/command.mts"

const pinned = /^(effect|@effect\/.+|alchemy|@alchemy\.run\/.+)$/
const dependencyFields = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const

const Specs = Schema.Record(Schema.String, Schema.String)
const Dependencies = Schema.optional(Specs)
const Manifest = Schema.fromJsonString(
  Schema.Struct({
    dependencies: Dependencies,
    devDependencies: Dependencies,
    peerDependencies: Dependencies,
    optionalDependencies: Dependencies,
  })
)
const Projects = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ path: Schema.String }))
)

const rootFile = Effect.fnUntraced(function* (name: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  return yield* fs.readFileString(path.resolve(import.meta.dirname, "..", name))
})

const workspaceProjects = Effect.gen(function* () {
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dirname, "..")
  const listed = yield* stdoutOf(
    "vp",
    ["exec", "pnpm", "ls", "-r", "--depth", "-1", "--json"],
    { cwd: root }
  )
  const projects = yield* Schema.decodeEffect(Projects)(listed)
  return { root, dirs: projects.map((project) => project.path) }
})

const workspaceDependencies = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const { root, dirs } = yield* workspaceProjects
  const listed = yield* Effect.forEach(dirs, (dir) =>
    Effect.gen(function* () {
      const manifest = yield* Schema.decodeEffect(Manifest)(
        yield* fs.readFileString(path.join(dir, "package.json"))
      )
      return dependencyFields.flatMap((field) =>
        Object.entries(manifest[field] ?? {}).map(([name, spec]) => ({
          name,
          spec,
          where: `${path.relative(root, dir) || "."} ${field} ${name}: ${spec}`,
        }))
      )
    })
  )
  return listed.flat()
})

const WorkspaceFile = Schema.Struct({
  catalog: Dependencies,
  catalogs: Schema.optional(Schema.Record(Schema.String, Specs)),
  overrides: Dependencies,
})

// The specs pnpm-workspace.yaml holds, which a manifest's `catalog:` hides.
const workspaceFileSpecs = Effect.fnUntraced(function* (text: string) {
  const file = yield* Schema.decodeUnknownEffect(WorkspaceFile)(parse(text))
  const named = Object.entries(file.catalogs ?? {}).map(
    ([name, specs]) => [`catalogs.${name}`, specs] as const
  )
  const sections = [
    ["catalog", file.catalog] as const,
    ...named,
    ["overrides", file.overrides] as const,
  ]
  return sections.flatMap(([section, specs]) =>
    Object.entries(specs ?? {}).map(([name, spec]) => ({
      spec,
      where: `pnpm-workspace.yaml ${section} ${name}: ${spec}`,
    }))
  )
})

// An npm alias without a version means latest, as an empty spec does.
const isDistTag = ({ spec }: { readonly spec: string }) => {
  const alias = /^npm:@?[^@]+(?:@(.*))?$/.exec(spec)
  const version = alias ? (alias[1] ?? "") : spec
  return /^\*?$|^(?!v\d|x(?:\.|$))[a-z][\w.-]*$/i.test(version)
}

// What pnpm 11 adds when it downloads the packageManager pnpm: an importer
// entry, a package and a snapshot, which pnpm 12 neither writes nor prunes.
const pnpmExeEntries = (lockfile: string) =>
  lockfile.match(/^ +'@pnpm\/exe(?:@[^']*)?':$/gm) ?? []

// In-process deploys import the app stacks from packages/deploy, so a second
// alchemy or effect copy (a peer variant) would split their services.
const singleCopy = ["alchemy", "effect"]

// "a@1(b@2(c@3))(d@4)" -> ["(b@2(c@3))", "(d@4)"]
const peerGroups = (key: string): string[] => {
  const groups: string[] = []
  let depth = 0
  let start = 0
  // By UTF-16 index, the unit `slice` counts in.
  for (let i = 0; i < key.length; i++) {
    const ch = key[i]
    if (ch === "(" && depth++ === 0) start = i
    if (ch === ")" && --depth === 0) groups.push(key.slice(start, i + 1))
  }
  return groups
}

const snapshotSplits = Effect.fnUntraced(function* (lockfile: string) {
  const snapshots = lockfile.split(/^snapshots:$/m)[1] ?? ""
  const keys = [...snapshots.matchAll(/^ {2}'?([^\s'][^']*?)'?:/gm)].map(
    ([, key]) => key
  )
  return singleCopy.flatMap((name) => {
    const variants = keys
      .filter((key) => key.startsWith(`${name}@`))
      .map(peerGroups)
    if (variants.length < 2) return []
    const shared = variants.reduce((common, groups) =>
      common.filter((group) => groups.includes(group))
    )
    const differing = variants.map((groups) =>
      groups.filter((group) => !shared.includes(group)).join("")
    )
    return [
      `pnpm-lock.yaml holds ${variants.length} ${name}@ snapshots whose peers differ: ${differing.join(" vs ")}. Run \`vp dedupe\`.`,
    ]
  })
})

const twoAlchemySnapshots = `lockfileVersion: '9.0'

packages:

  alchemy@2.0.0-beta.85:
    resolution: {integrity: sha512-x}

snapshots:

  alchemy@2.0.0-beta.85(effect@4.1.2)(vite@8.3.4(yaml@2.9.1))(ws@8.22.0):
    dependencies:
      effect: 4.1.2

  alchemy@2.0.0-beta.85(effect@4.1.2)(vite@8.3.4(yaml@2.9.1))(ws@8.22.1):
    dependencies:
      effect: 4.1.2

  effect@4.1.2: {}
`

const taggedWorkspaceFile = `packages: ["apps/*"]
catalog:
  effect: &effect latest
  alchemy: 2.0.0-beta.85
catalogs:
  next:
    react: rc
    react-dom: ^19.0.0
overrides:
  ws: npm:ws@latest
  vite: "-"
  zod: $zod
  a: npm:@scope/b
  c: npm:@scope/b@^1.0.0
  d: link:../d@next
  e: workspace:*
  f: v1.2.3
`

const pnpm11Lockfile = `importers:

  .:
    packageManagerDependencies:
      '@pnpm/exe':
        specifier: 12.23.0
        version: 12.23.0

packages:

  '@pnpm/exe.linux-x64@12.23.0':
    cpu: [x64]

  '@pnpm/exe@12.23.0':
    hasBin: true
`

layer(NodeServices.layer)("catalog pins", (it) => {
  it.effect("pnpm lists the workspace projects", () =>
    Effect.gen(function* () {
      const { root, dirs } = yield* workspaceProjects
      assert.include(dirs, root)
    })
  )

  it.effect("every Effect and Alchemy dependency comes from the catalog", () =>
    Effect.gen(function* () {
      const uncataloged = (yield* workspaceDependencies).filter(
        ({ name, spec }) => pinned.test(name) && !spec.startsWith("catalog:")
      )
      assert.deepStrictEqual(
        uncataloged.map(({ where }) => where),
        []
      )
    })
  )

  // Decision: an install moves no version its PR does not name
  // (docs/adr/0026-an-install-moves-no-version-its-pr-does-not-name.md)
  it.effect("no dependency is specified by a dist tag", () =>
    Effect.gen(function* () {
      const workspaceFile = yield* rootFile("pnpm-workspace.yaml")
      const tagged = [
        ...(yield* workspaceDependencies),
        ...(yield* workspaceFileSpecs(workspaceFile)),
      ].filter(isDistTag)
      assert.deepStrictEqual(
        tagged.map(({ where }) => where),
        []
      )
    })
  )

  it.effect("a dist tag in the catalogs or the overrides is reported", () =>
    Effect.gen(function* () {
      const specs = yield* workspaceFileSpecs(taggedWorkspaceFile)
      assert.deepStrictEqual(
        specs.filter(isDistTag).map(({ where }) => where),
        [
          "pnpm-workspace.yaml catalog effect: latest",
          "pnpm-workspace.yaml catalogs.next react: rc",
          "pnpm-workspace.yaml overrides ws: npm:ws@latest",
          "pnpm-workspace.yaml overrides a: npm:@scope/b",
        ]
      )
    })
  )

  // Decision: an install moves no version its PR does not name
  // (docs/adr/0026-an-install-moves-no-version-its-pr-does-not-name.md)
  it.effect("the lockfile holds one Vitest version", () =>
    Effect.gen(function* () {
      const lockfile = yield* rootFile("pnpm-lock.yaml")
      assert.lengthOf(
        [...lockfile.matchAll(/^ {2}vitest@([^\s(]+):$/gm)].map(
          ([, version]) => version
        ),
        1,
        'Set every "vitest" to the version vite-plus pins'
      )
    })
  )

  // Decision: vp is the CLI; pnpm resolves underneath; turbo still runs the tasks
  // (docs/adr/0021-vp-is-the-cli-pnpm-resolves-underneath-turbo-still-runs-the-tasks.md)
  it.effect("the lockfile holds no @pnpm/exe entry", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        pnpmExeEntries(yield* rootFile("pnpm-lock.yaml")),
        [],
        "A global pnpm 11 wrote these. Delete the lockfile's first YAML document, then run `vp exec pnpm install --lockfile-only`, and call pnpm as `vp exec pnpm`"
      )
    })
  )

  it.effect("each @pnpm/exe entry pnpm 11 writes is reported", () =>
    Effect.sync(() => {
      assert.lengthOf(pnpmExeEntries(pnpm11Lockfile), 2)
    })
  )

  it.effect("the lockfile holds one alchemy and one effect snapshot", () =>
    Effect.gen(function* () {
      const lockfile = yield* rootFile("pnpm-lock.yaml")
      assert.deepStrictEqual(yield* snapshotSplits(lockfile), [])
    })
  )

  it.effect(
    "two alchemy snapshots are reported with the peers that differ",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* snapshotSplits(twoAlchemySnapshots), [
          "pnpm-lock.yaml holds 2 alchemy@ snapshots whose peers differ: (ws@8.22.0) vs (ws@8.22.1). Run `vp dedupe`.",
        ])
      })
  )
})
