import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Path } from "effect"
import { TestConsole } from "effect/testing"

import { CheckFailed } from "./lib/check.mts"
import { memoryFileSystem } from "./lib/testing.mts"
import { checkVpVersion } from "./vp-version.mts"

const repo = (files: Record<string, string>) =>
  Layer.merge(memoryFileSystem(files), Path.layer)

const manifest = (devDependencies: Record<string, string>) =>
  JSON.stringify({ name: "kumora", devDependencies })

const checkout = "      - uses: actions/checkout@v5"

// A setup-vp step with one more input, or none.
const setupVp = (input?: string) =>
  [
    "      - uses: voidzero-dev/setup-vp@cab1ab9eaff52d4857875f4f2c016e36af8f2c76",
    "        with:",
    "          node-version-file: .node-version",
    ...(input === undefined ? [] : [`          ${input}`]),
  ].join("\n")

// A workflow with one job per entry, made of these steps.
const workflow = (jobs: Record<string, ReadonlyArray<string>>) =>
  [
    "jobs:",
    ...Object.entries(jobs).flatMap(([job, steps]) => [
      `  ${job}:`,
      "    steps:",
      ...steps,
      "      - run: vp install --frozen-lockfile",
    ]),
  ].join("\n")

describe("checkVpVersion", () => {
  it.effect(
    "passes when every setup-vp step follows a checkout and names no version",
    () =>
      Effect.gen(function* () {
        yield* checkVpVersion("/repo")
        assert.deepStrictEqual(yield* TestConsole.logLines, [
          "vp 1.8.0 in package.json, which 3 setup-vp steps install.",
        ])
      }).pipe(
        Effect.provide(
          repo({
            "/repo/package.json": manifest({ "vite-plus": "1.8.0" }),
            "/repo/.github/workflows/ci.yml": workflow({
              static: [checkout, setupVp()],
              tests: [checkout, setupVp("cache: true")],
            }),
            "/repo/.github/workflows/release.yml": workflow({
              release: [checkout, setupVp()],
            }),
            "/repo/.github/workflows/notes.md": "setup-vp version: 0.1.0",
          })
        )
      )
  )

  it.effect(
    "fails naming each setup-vp step that could install another version",
    () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(checkVpVersion("/repo"))
        assert.instanceOf(error, CheckFailed)
        assert.include(error.summary, "1.8.0")
        assert.deepStrictEqual(error.findings, [
          ".github/workflows/ci.yml same: sets version",
          ".github/workflows/ci.yml file: sets version-file",
          ".github/workflows/ci.yml elsewhere: sets working-directory",
          ".github/workflows/teardown.yml destroy: runs before a checkout",
          ".github/workflows/teardown.yml sweep: runs before a checkout",
        ])
      }).pipe(
        Effect.provide(
          repo({
            "/repo/package.json": manifest({ "vite-plus": "1.8.0" }),
            "/repo/.github/workflows/ci.yml": workflow({
              static: [checkout, setupVp()],
              // The pin's own version too: the next bump leaves it behind.
              same: [checkout, setupVp("version: 1.8.0")],
              file: [checkout, setupVp("version-file: apps/web/package.json")],
              elsewhere: [checkout, setupVp("working-directory: apps/web")],
            }),
            "/repo/.github/workflows/teardown.yml": workflow({
              destroy: [setupVp()],
              sweep: [setupVp(), checkout],
            }),
          })
        )
      )
  )

  it.effect("fails when the root pins no exact vite-plus version", () =>
    Effect.gen(function* () {
      const pins: ReadonlyArray<Record<string, string>> = [
        {},
        { "vite-plus": "^1.8.0" },
      ]
      for (const devDependencies of pins) {
        const error = yield* Effect.flip(
          checkVpVersion("/repo").pipe(
            Effect.provide(
              repo({
                "/repo/package.json": manifest(devDependencies),
                "/repo/.github/workflows/ci.yml": workflow({
                  static: [checkout, setupVp()],
                }),
              })
            )
          )
        )
        assert.instanceOf(error, CheckFailed)
        assert.include(error.summary, "exact vite-plus devDependency")
      }
    })
  )

  it.effect("fails when no workflow sets up vp with setup-vp", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(checkVpVersion("/repo"))
      assert.instanceOf(error, CheckFailed)
      assert.include(error.summary, "No workflow step uses setup-vp")
    }).pipe(
      Effect.provide(
        repo({
          "/repo/package.json": manifest({ "vite-plus": "1.8.0" }),
          "/repo/.github/workflows/ci.yml":
            "jobs:\n  static:\n    steps:\n      - uses: pnpm/action-setup@v6\n",
        })
      )
    )
  )
})
