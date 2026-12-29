// Fails when a workflow's setup-vp step names a version of its own, or runs
// before a checkout. The action reads the root `vite-plus` devDependency from the
// checked-out package.json, so a bump there is the whole bump. A step with a
// version of its own is left behind by the next one, and a step with no
// package.json to read installs the latest vp without a word. Workers Builds
// installs no vp.
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { parse } from "yaml"

import { CheckFailed } from "./lib/check.mts"

// Decision: vp is the CLI; pnpm resolves underneath; turbo still runs the tasks
// (docs/adr/0021-vp-is-the-cli-pnpm-resolves-underneath-turbo-still-runs-the-tasks.md)
const setupVp = /^voidzero-dev\/setup-vp@/
const checkout = /^actions\/checkout@/
const exactVersion = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/
// The inputs that make the action read another version, or another package.json.
const overrides = ["version", "version-file", "working-directory"]

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    devDependencies: Schema.optional(
      Schema.Record(Schema.String, Schema.String)
    ),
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

// One setup-vp step: where it is, and what could make it install another vp.
interface Install {
  readonly site: string
  readonly faults: ReadonlyArray<string>
}

const setupVpSteps = Effect.fn("setupVpSteps")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = ".github/workflows"
  const files = (yield* fs.readDirectory(path.join(root, dir)))
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()
  return yield* Effect.forEach(files, (file) =>
    fs.readFileString(path.join(root, dir, file)).pipe(
      Effect.flatMap((text) =>
        Schema.decodeUnknownEffect(Workflow)(parse(text))
      ),
      Effect.map(({ jobs }) =>
        Object.entries(jobs).flatMap(([job, { steps = [] }]) => {
          const checkedOut = steps.findIndex((step) =>
            checkout.test(step.uses ?? "")
          )
          return steps.flatMap((step, at): ReadonlyArray<Install> =>
            setupVp.test(step.uses ?? "")
              ? [
                  {
                    site: `${dir}/${file} ${job}`,
                    faults: [
                      ...(checkedOut === -1 || checkedOut > at
                        ? ["runs before a checkout"]
                        : []),
                      ...overrides
                        .filter((input) => step.with?.[input] !== undefined)
                        .map((input) => `sets ${input}`),
                    ],
                  },
                ]
              : []
          )
        })
      )
    )
  ).pipe(Effect.map((perFile) => perFile.flat()))
})

export const checkVpVersion = Effect.fn("checkVpVersion")(function* (
  root: string
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const { devDependencies = {} } = yield* Schema.decodeEffect(Manifest)(
    yield* fs.readFileString(path.join(root, "package.json"))
  )
  const pin = devDependencies["vite-plus"]
  if (pin === undefined || !exactVersion.test(pin))
    return yield* new CheckFailed({
      summary: `package.json needs an exact vite-plus devDependency, such as "1.8.0", for setup-vp to install. It has:`,
      findings: [pin ?? "none"],
    })
  const installs = yield* setupVpSteps(root)
  if (installs.length === 0)
    return yield* new CheckFailed({
      summary:
        "No workflow step uses setup-vp, so this check reads no vp version. Point it at the step that installs vp now:",
      findings: [".github/workflows"],
    })
  const faulty = installs.flatMap(({ site, faults }) =>
    faults.map((fault) => `${site}: ${fault}`)
  )
  if (faulty.length > 0)
    return yield* new CheckFailed({
      summary: `Each setup-vp step must install the root vite-plus devDependency (${pin}): after a checkout, with no version, version-file or working-directory. Breaks this:`,
      findings: faulty,
    })
  yield* Console.log(
    `vp ${pin} in package.json, which ${installs.length} setup-vp steps install.`
  )
})
