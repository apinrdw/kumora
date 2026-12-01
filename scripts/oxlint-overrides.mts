// Checks the overrides in the lint block of the root vite.config.ts. An
// override's rule options replace the earlier ones rather than merge, so it
// silently drops each ban it doesn't restate. Fails when an override of a rule
// in banRules omits a ban the root or an earlier override listed.
import { Console, Effect, Schema } from "effect"

import { CheckFailed } from "./lib/check.mts"

const importRule = "no-restricted-imports"

const banRules = [
  importRule,
  "kumora/restricted-syntax",
  "no-restricted-properties",
  "no-restricted-globals",
]

// By rule, the bans (as banKey writes them) an override may leave out and the only files it may do so
// for. Each of these overrides says why in vite.config.ts.
const allowedOmissions: Readonly<
  Record<string, Readonly<Record<string, ReadonlyArray<string>>>>
> = {
  [importRule]: {
    '{"name":"cloudflare:workers"}': [
      "packages/server/src/bridge.ts",
      "packages/server/src/workflow.ts",
    ],
  },
  "kumora/restricted-syntax": {
    '{"selector":"ThrowStatement"}': [
      "apps/web/src/routes/**",
      "apps/dashboard/src/routes/**",
    ],
  },
  "no-restricted-properties": {
    '{"object":"process","property":"env"}': [
      "packages/deploy/src/token-swap.ts",
      "packages/deploy/tests/token-swap.test.ts",
    ],
  },
}

const mayOmit = Effect.fnUntraced(function* (
  rule: string,
  ban: string,
  files: ReadonlyArray<string>
) {
  return files.every((file) => allowedOmissions[rule]?.[ban]?.includes(file))
})

const Entries = Schema.optional(Schema.Array(Schema.Unknown))
const ImportOptions = Schema.Array(
  Schema.Struct({ paths: Entries, patterns: Entries })
)
const Rules = Schema.optional(Schema.Record(Schema.String, Schema.Unknown))
const Config = Schema.Struct({
  rules: Rules,
  overrides: Schema.optional(
    Schema.Array(
      Schema.Struct({ files: Schema.Array(Schema.String), rules: Rules })
    )
  ),
})

// A ban's entry without its message, so a narrower entry is another ban.
const banKey = Effect.fnUntraced(function* (entry: unknown) {
  return JSON.stringify(entry, (key, value: unknown) =>
    key === "message" ? undefined : value
  )
})

// The bans a banRules rule lists, by key; none when it is off.
const listedBans = Effect.fnUntraced(function* (
  rule: string,
  options: unknown
) {
  if (!Array.isArray(options)) return []
  const [severity, ...entries] = options as ReadonlyArray<unknown>
  if (severity === "off" || severity === "allow" || severity === 0) return []
  const bans =
    rule === importRule
      ? (yield* Schema.decodeUnknownEffect(ImportOptions)(entries)).flatMap(
          ({ paths = [], patterns = [] }) => [...paths, ...patterns]
        )
      : entries
  return yield* Effect.forEach(bans, banKey)
})

// Each ban of `rule` the root or an earlier override lists and a later
// override drops.
const droppedBans = Effect.fnUntraced(function* (
  config: typeof Config.Type,
  rule: string
) {
  const earlier = new Set(yield* listedBans(rule, config.rules?.[rule]))
  const findings: Array<string> = []
  for (const [index, { files, rules }] of (config.overrides ?? []).entries()) {
    if (rules === undefined || !(rule in rules)) continue
    const bans = yield* listedBans(rule, rules[rule])
    for (const ban of earlier)
      if (!bans.includes(ban) && !(yield* mayOmit(rule, ban, files)))
        findings.push(
          `overrides[${index}] (${files.join(", ")}): ${rule} drops ${ban}`
        )
    for (const ban of bans) earlier.add(ban)
  }
  return findings
})

export const checkOxlintOverrides = Effect.fn("checkOxlintOverrides")(
  function* (lint: unknown) {
    const config = yield* Schema.decodeUnknownEffect(Config)(lint)
    if (
      (yield* listedBans(importRule, config.rules?.[importRule])).length === 0
    )
      return yield* new CheckFailed({
        summary: "The root rules must list import bans (vite.config.ts):",
        findings: [importRule],
      })
    const findings = (yield* Effect.forEach(banRules, (rule) =>
      droppedBans(config, rule)
    )).flat()
    if (findings.length > 0)
      return yield* new CheckFailed({
        summary:
          "An override's rule options replace the root's and earlier overrides', so it must restate their bans (vite.config.ts):",
        findings,
      })
    yield* Console.log(
      `Checked ${config.overrides?.length ?? 0} overrides, none drops a ban it must restate.`
    )
  }
)
