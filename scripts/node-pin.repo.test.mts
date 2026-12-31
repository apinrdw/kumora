// .node-version is the one place that names the repo's Node. The other places
// that must name it, because their reader takes no file, are held to it here.
// Decision: .node-version pins Node, and every other mention follows it
// (docs/adr/0034-node-version-pins-node-and-every-other-mention-follows-it.md)
import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import { parse } from "yaml"

import { repoRoot } from "./lib/check.mts"
import { projectDirs } from "./lib/workspace.mts"

const Specs = Schema.optional(Schema.Record(Schema.String, Schema.String))
const Manifest = Schema.fromJsonString(
  Schema.Struct({
    engines: Specs,
    dependencies: Specs,
    devDependencies: Specs,
  })
)

const Workflow = Schema.Struct({
  jobs: Schema.Record(
    Schema.String,
    Schema.Struct({
      steps: Schema.optional(
        Schema.Array(
          Schema.Struct({
            uses: Schema.optional(Schema.String),
            with: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
          })
        )
      ),
    })
  ),
})

const pinnedMajor = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const pin = yield* fs.readFileString(
    path.resolve(import.meta.dirname, "../.node-version")
  )
  assert.match(pin, /^\d+\n$/, ".node-version holds a major version alone")
  return pin.trim()
})

layer(NodeServices.layer)("the Node pin", (it) => {
  it.effect("is the Node that runs these tests", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        process.versions.node.split(".")[0],
        yield* pinnedMajor
      )
    })
  )

  // Turbo hashes the root's engines and not .node-version, so this also makes
  // a new pin miss every cached pass.
  it.effect("is the Node each package.json asks for and is typed against", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* repoRoot
      const major = yield* pinnedMajor
      const mentions = yield* Effect.forEach(yield* projectDirs, (dir) =>
        Effect.gen(function* () {
          const file = path.join(dir, "package.json")
          const manifest = yield* Schema.decodeEffect(Manifest)(
            yield* fs.readFileString(file)
          )
          const where = path.relative(root, file)
          const types = {
            ...manifest.dependencies,
            ...manifest.devDependencies,
          }["@types/node"]
          return [
            ...(dir === root || manifest.engines?.node !== undefined
              ? [`${where} engines.node ${manifest.engines?.node}`]
              : []),
            ...(types === undefined ? [] : [`${where} @types/node ${types}`]),
          ]
        })
      )
      const allowed = [`engines.node ${major}.x`, `@types/node ^${major}`]
      assert.deepStrictEqual(
        mentions
          .flat()
          .filter((mention) => !allowed.some((end) => mention.endsWith(end))),
        []
      )
    })
  )

  it.effect("is what every workflow's setup-vp step installs", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = path.resolve(import.meta.dirname, "../.github/workflows")
      const files = (yield* fs.readDirectory(dir)).filter((name) =>
        /\.ya?ml$/.test(name)
      )
      const steps = (yield* Effect.forEach(files, (file) =>
        Effect.gen(function* () {
          const { jobs } = yield* Schema.decodeUnknownEffect(Workflow)(
            parse(yield* fs.readFileString(path.join(dir, file)))
          )
          return Object.entries(jobs).flatMap(([job, { steps: all = [] }]) =>
            all
              .filter(({ uses }) => uses?.startsWith("voidzero-dev/setup-vp@"))
              .map((step) => ({ site: `${file} ${job}`, with: step.with }))
          )
        })
      )).flat()
      assert.isAbove(steps.length, 0, "found a setup-vp step")
      assert.deepStrictEqual(
        steps
          .filter(
            (step) =>
              step.with?.["node-version-file"] !== ".node-version" ||
              // The action takes this one over the file.
              step.with["node-version"] !== undefined
          )
          .map(({ site }) => site),
        []
      )
    })
  )
})
