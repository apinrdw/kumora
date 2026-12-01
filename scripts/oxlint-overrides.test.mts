import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { TestConsole } from "effect/testing"

import config from "../vite.config.ts"
import { CheckFailed } from "./lib/check.mts"
import { checkOxlintOverrides } from "./oxlint-overrides.mts"

const rootPaths = [
  { name: "cloudflare:workers", message: "Use WorkerEnv." },
  { name: "zod", message: "Use Schema." },
]
const rootPatterns = [{ group: ["**/repos/**", "repos/**"], message: "Ref." }]

const imports = (
  paths: ReadonlyArray<object>,
  patterns: ReadonlyArray<object>
) => ["error", { paths, patterns }]

// A lint block, as vite.config.ts holds it.
const check = (overrides: ReadonlyArray<object>) =>
  checkOxlintOverrides({
    rules: { "no-restricted-imports": imports(rootPaths, rootPatterns) },
    overrides,
  })

// The findings of a check that must fail with CheckFailed.
const findingsOf = (overrides: ReadonlyArray<object>) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(check(overrides))
    if (!(error instanceof CheckFailed)) return assert.fail(String(error))
    return error.findings
  })

const fsBan = { regex: "^(node:)?fs(/.*)?$", message: "Use FileSystem." }

describe("checkOxlintOverrides", () => {
  it.effect("passes when each override restates the root bans", () =>
    Effect.gen(function* () {
      yield* check([
        {
          files: ["scripts/**"],
          rules: {
            "no-restricted-imports": imports(rootPaths, [
              ...rootPatterns,
              fsBan,
            ]),
          },
        },
        { files: ["apps/web/src/**"], rules: { "no-var": "error" } },
      ])
      assert.deepStrictEqual(yield* TestConsole.logLines, [
        "Checked 2 overrides, none drops a ban it must restate.",
      ])
    })
  )

  it.effect("fails naming a root path an override omits", () =>
    Effect.gen(function* () {
      const findings = yield* findingsOf([
        {
          files: ["scripts/**"],
          rules: {
            "no-restricted-imports": imports([rootPaths[0]], rootPatterns),
          },
        },
      ])
      assert.deepStrictEqual(findings, [
        'overrides[0] (scripts/**): no-restricted-imports drops {"name":"zod"}',
      ])
    })
  )

  it.effect("fails naming a root pattern an override omits", () =>
    Effect.gen(function* () {
      const findings = yield* findingsOf([
        {
          files: ["scripts/**"],
          rules: { "no-restricted-imports": imports(rootPaths, [fsBan]) },
        },
      ])
      assert.deepStrictEqual(findings, [
        'overrides[0] (scripts/**): no-restricted-imports drops {"group":["**/repos/**","repos/**"]}',
      ])
    })
  )

  it.effect("fails naming an import ban of an earlier override", () =>
    Effect.gen(function* () {
      const findings = yield* findingsOf([
        {
          files: ["scripts/**"],
          rules: {
            "no-restricted-imports": imports(rootPaths, [
              ...rootPatterns,
              fsBan,
            ]),
          },
        },
        {
          files: ["scripts/a.mts"],
          rules: { "no-restricted-imports": imports(rootPaths, rootPatterns) },
        },
      ])
      assert.deepStrictEqual(findings, [
        'overrides[1] (scripts/a.mts): no-restricted-imports drops {"regex":"^(node:)?fs(/.*)?$"}',
      ])
    })
  )

  it.effect("fails on an override that sets the rule without options", () =>
    Effect.gen(function* () {
      const findings = yield* findingsOf([
        { files: ["scripts/**"], rules: { "no-restricted-imports": "off" } },
      ])
      assert.deepStrictEqual(findings, [
        'overrides[0] (scripts/**): no-restricted-imports drops {"name":"cloudflare:workers"}',
        'overrides[0] (scripts/**): no-restricted-imports drops {"name":"zod"}',
        'overrides[0] (scripts/**): no-restricted-imports drops {"group":["**/repos/**","repos/**"]}',
      ])
    })
  )

  it.effect("only the bridge may omit cloudflare:workers", () =>
    Effect.gen(function* () {
      const withoutWorkers = {
        "no-restricted-imports": imports([rootPaths[1]], rootPatterns),
      }
      const findings = yield* findingsOf([
        { files: ["packages/server/src/bridge.ts"], rules: withoutWorkers },
        { files: ["packages/server/src/**"], rules: withoutWorkers },
      ])
      assert.deepStrictEqual(findings, [
        'overrides[1] (packages/server/src/**): no-restricted-imports drops {"name":"cloudflare:workers"}',
      ])
    })
  )

  const syntax = (...selectors: ReadonlyArray<string>) => ({
    "kumora/restricted-syntax": [
      "error",
      ...selectors.map((selector) => ({ selector, message: "Fix it." })),
    ],
  })

  it.effect(
    "fails naming each ban of an earlier override a later one drops",
    () =>
      Effect.gen(function* () {
        const findings = yield* findingsOf([
          {
            files: ["apps/web/src/**"],
            rules: syntax("ThrowStatement", "A", "B"),
          },
          { files: ["apps/web/src/routes/**"], rules: syntax("A") },
          { files: ["apps/web/src/x.ts"], rules: syntax("A", "B") },
          {
            files: ["apps/web/src/y.ts"],
            rules: {
              "kumora/restricted-syntax": [
                "off",
                ...syntax("A")["kumora/restricted-syntax"].slice(1),
              ],
            },
          },
        ])
        assert.deepStrictEqual(findings, [
          'overrides[1] (apps/web/src/routes/**): kumora/restricted-syntax drops {"selector":"B"}',
          'overrides[2] (apps/web/src/x.ts): kumora/restricted-syntax drops {"selector":"ThrowStatement"}',
          'overrides[3] (apps/web/src/y.ts): kumora/restricted-syntax drops {"selector":"ThrowStatement"}',
          'overrides[3] (apps/web/src/y.ts): kumora/restricted-syntax drops {"selector":"A"}',
          'overrides[3] (apps/web/src/y.ts): kumora/restricted-syntax drops {"selector":"B"}',
        ])
      })
  )

  it.effect("only the token swap may drop the process.env ban", () =>
    Effect.gen(function* () {
      const properties = (...names: ReadonlyArray<string>) => ({
        "no-restricted-properties": [
          "error",
          ...names.map((property) => ({ object: "process", property })),
        ],
      })
      const findings = yield* findingsOf([
        { files: ["scripts/**"], rules: properties("exit", "env") },
        {
          files: ["packages/deploy/src/token-swap.ts"],
          rules: properties("exit"),
        },
        { files: ["scripts/a.mts"], rules: properties("exit") },
      ])
      assert.deepStrictEqual(findings, [
        'overrides[2] (scripts/a.mts): no-restricted-properties drops {"object":"process","property":"env"}',
      ])
    })
  )

  it.effect("fails on a root ban an override drops, in any rule", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        checkOxlintOverrides({
          rules: {
            "no-restricted-imports": imports(rootPaths, rootPatterns),
            "no-restricted-globals": ["error", { name: "Promise" }],
          },
          overrides: [
            {
              files: ["scripts/**"],
              rules: { "no-restricted-globals": ["error", { name: "x" }] },
            },
          ],
        })
      )
      if (!(error instanceof CheckFailed)) return assert.fail(String(error))
      assert.deepStrictEqual(error.findings, [
        'overrides[0] (scripts/**): no-restricted-globals drops {"name":"Promise"}',
      ])
    })
  )

  it.effect("fails when the root lists no import bans", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(checkOxlintOverrides({ rules: {} }))
      assert.instanceOf(error, CheckFailed)
    })
  )

  it.effect("fails on a ban an override narrows", () =>
    Effect.gen(function* () {
      const narrowed = { ...rootPaths[1], importNames: ["z"] }
      const findings = yield* findingsOf([
        {
          files: ["scripts/**"],
          rules: {
            "no-restricted-imports": imports(
              [rootPaths[0], narrowed],
              rootPatterns
            ),
          },
        },
      ])
      assert.deepStrictEqual(findings, [
        'overrides[0] (scripts/**): no-restricted-imports drops {"name":"zod"}',
      ])
    })
  )

  it.effect("fails naming a ban listed beside paths, or as a string", () =>
    Effect.gen(function* () {
      const findings = yield* findingsOf([
        {
          files: ["scripts/**"],
          rules: {
            "no-restricted-imports": [
              ...imports(rootPaths, rootPatterns),
              { name: "fs" },
              "os",
            ],
          },
        },
        {
          files: ["scripts/a.mts"],
          rules: { "no-restricted-imports": imports(rootPaths, rootPatterns) },
        },
      ])
      assert.deepStrictEqual(findings, [
        'overrides[1] (scripts/a.mts): no-restricted-imports drops {"name":"fs"}',
        'overrides[1] (scripts/a.mts): no-restricted-imports drops "os"',
      ])
    })
  )

  it.effect(
    "passes a ban restated in another key order, or at severity 2",
    () =>
      check([
        {
          files: ["scripts/**"],
          rules: {
            "no-restricted-properties": [
              "error",
              { object: "a", property: "b" },
            ],
          },
        },
        {
          files: ["scripts/a.mts"],
          rules: {
            "no-restricted-properties": [2, { property: "b", object: "a" }],
          },
        },
      ])
  )

  it.effect("fails on a rule turned off by number", () =>
    Effect.gen(function* () {
      const findings = yield* findingsOf([
        {
          files: ["scripts/**"],
          rules: {
            "no-restricted-imports": [
              0,
              ...imports(rootPaths, rootPatterns).slice(1),
            ],
          },
        },
      ])
      assert.lengthOf(findings, 3)
    })
  )

  it.effect("fails naming a ban on a property of any object", () =>
    Effect.gen(function* () {
      const property = (name: string) => ({
        "no-restricted-properties": ["error", { property: name }],
      })
      const findings = yield* findingsOf([
        { files: ["scripts/**"], rules: property("a") },
        { files: ["scripts/b.mts"], rules: property("b") },
      ])
      assert.deepStrictEqual(findings, [
        'overrides[1] (scripts/b.mts): no-restricted-properties drops {"property":"a"}',
      ])
    })
  )

  it.effect("the repo's lint config restates every ban it replaces", () =>
    checkOxlintOverrides(config.lint)
  )
})
