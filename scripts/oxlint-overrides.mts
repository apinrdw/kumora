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

// By rule, the bans an override may leave out and the only files it may do so
// for. Each of these overrides says why in vite.config.ts.
const allowedOmissions: Readonly<
  Record<string, Readonly<Record<string, ReadonlyArray<string>>>>
> = {
  [importRule]: {
    "cloudflare:workers": [
      "packages/server/src/bridge.ts",
      "packages/server/src/workflow.ts",
    ],
  },
  "kumora/restricted-syntax": {
    ThrowStatement: ["apps/web/src/routes/**", "apps/dashboard/src/routes/**"],
  },
  "no-restricted-properties": {
    "process.env": [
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

// One ban in a banRules rule's options, which no-restricted-imports nests in
// paths and patterns.
const Ban = Schema.Union([
  Schema.Struct({ selector: Schema.String }),
  Schema.Struct({ object: Schema.String, property: Schema.String }),
  Schema.Struct({ name: Schema.String }),
  Schema.Struct({ group: Schema.Array(Schema.String) }),
  Schema.Struct({ regex: Schema.String }),
])
const ImportBans = Schema.Struct({
  paths: Schema.optional(Schema.Array(Ban)),
  patterns: Schema.optional(Schema.Array(Ban)),
})
const Options = Schema.TupleWithRest(Schema.Tuple([Schema.String]), [
  Schema.Union([Ban, ImportBans]),
])
const Rules = Schema.optional(Schema.Record(Schema.String, Schema.Unknown))
const Config = Schema.Struct({
  rules: Rules,
  overrides: Schema.optional(
    Schema.Array(
      Schema.Struct({ files: Schema.Array(Schema.String), rules: Rules })
    )
  ),
})

const describe = Effect.fnUntraced(function* (ban: typeof Ban.Type) {
  if ("selector" in ban) return ban.selector
  if ("object" in ban) return `${ban.object}.${ban.property}`
  if ("name" in ban) return ban.name
  return "group" in ban
    ? `group ${JSON.stringify(ban.group)}`
    : `regex ${ban.regex}`
})

// The bans a banRules rule holds at error, by name; below error, none.
const listedBans = Effect.fnUntraced(function* (options: unknown) {
  if (!Array.isArray(options)) return []
  const [severity, ...listed] =
    yield* Schema.decodeUnknownEffect(Options)(options)
  if (severity !== "error") return []
  const bans = listed.flatMap((ban) =>
    "paths" in ban || "patterns" in ban
      ? [...(ban.paths ?? []), ...(ban.patterns ?? [])]
      : [ban as typeof Ban.Type]
  )
  return yield* Effect.forEach(bans, describe)
})

// Each ban of `rule` the root or an earlier override lists and a later
// override drops.
const droppedBans = Effect.fnUntraced(function* (
  config: typeof Config.Type,
  rule: string
) {
  const earlier = new Set(yield* listedBans(config.rules?.[rule]))
  const findings: Array<string> = []
  for (const [index, { files, rules }] of (config.overrides ?? []).entries()) {
    if (rules === undefined || !(rule in rules)) continue
    const bans = yield* listedBans(rules[rule])
    for (const ban of earlier)
      if (!bans.includes(ban) && !(yield* mayOmit(rule, ban, files)))
        findings.push(
          `overrides[${index}] (${files.join(", ")}): ${rule} drops "${ban}"`
        )
    for (const ban of bans) earlier.add(ban)
  }
  return findings
})

export const checkOxlintOverrides = Effect.fn("checkOxlintOverrides")(
  function* (lint: unknown) {
    const config = yield* Schema.decodeUnknownEffect(Config)(lint)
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
