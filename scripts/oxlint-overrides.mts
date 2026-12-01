// Checks the overrides in the lint block of the root vite.config.ts. An
// override's rule options replace the earlier ones rather than merge, so it
// silently drops each ban it doesn't restate. Fails when an override's
// no-restricted-imports omits a root path or pattern, or when an override of a
// rule in listRules omits a ban an earlier override listed.
import { Console, Effect, Option, Schema } from "effect"

import { CheckFailed } from "./lib/check.mts"

const importRule = "no-restricted-imports"

const listRules = [
  "kumora/restricted-syntax",
  "no-restricted-properties",
  "no-restricted-globals",
]

// By rule, the bans an override may leave out and the only files it may do so
// for. Each of these overrides says why in vite.config.ts.
const allowedOmissions: Readonly<
  Record<string, Readonly<Record<string, ReadonlyArray<string>>>>
> = {
  "no-restricted-imports": {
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

// One entry of a listRules rule's options.
const Ban = Schema.Union([
  Schema.Struct({ selector: Schema.String }),
  Schema.Struct({ object: Schema.String, property: Schema.String }),
  Schema.Struct({ name: Schema.String }),
])
const BanList = Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Ban])

const Pattern = Schema.Struct({
  group: Schema.optional(Schema.Array(Schema.String)),
  regex: Schema.optional(Schema.String),
})
const ImportBans = Schema.Tuple([
  Schema.String,
  Schema.Struct({
    paths: Schema.optional(
      Schema.Array(Schema.Struct({ name: Schema.String }))
    ),
    patterns: Schema.optional(Schema.Array(Pattern)),
  }),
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

const describePattern = Effect.fnUntraced(function* ({
  group,
  regex,
}: typeof Pattern.Type) {
  return group === undefined
    ? `regex ${regex}`
    : `group ${JSON.stringify(group)}`
})

// The bans a listRules rule holds at error, by name; below error, none.
const listedBans = Effect.fnUntraced(function* (options: unknown) {
  if (!Array.isArray(options)) return []
  const [severity, ...bans] =
    yield* Schema.decodeUnknownEffect(BanList)(options)
  if (severity !== "error") return []
  return bans.map((ban) => {
    if ("selector" in ban) return ban.selector
    return "name" in ban ? ban.name : `${ban.object}.${ban.property}`
  })
})

// Each ban of `rule` an earlier override lists and a later one drops.
const droppedBans = Effect.fnUntraced(function* (
  overrides: NonNullable<typeof Config.Type.overrides>,
  rule: string
) {
  const earlier = new Set<string>()
  const findings: Array<string> = []
  for (const [index, { files, rules }] of overrides.entries()) {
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
    const [, rootBans] = yield* Schema.decodeUnknownEffect(ImportBans)(
      config.rules?.[importRule]
    )
    const overrides = config.overrides ?? []
    const rootPatterns = yield* Effect.forEach(
      rootBans.patterns ?? [],
      describePattern
    )
    const perOverride = yield* Effect.forEach(
      overrides,
      Effect.fnUntraced(function* ({ files, rules }, index) {
        if (rules === undefined || !(importRule in rules)) return []
        const where = `overrides[${index}] (${files.join(", ")})`
        const bans = Schema.decodeUnknownOption(ImportBans)(rules[importRule])
        if (Option.isNone(bans))
          return [
            `${where}: sets ${importRule} without the root paths and patterns`,
          ]
        const [, { paths = [], patterns = [] }] = bans.value
        const names = new Set(paths.map(({ name }) => name))
        const restated = new Set(
          yield* Effect.forEach(patterns, describePattern)
        )
        const omitted = yield* Effect.filter(
          (rootBans.paths ?? [])
            .map(({ name }) => name)
            .filter((name) => !names.has(name)),
          (name) =>
            Effect.map(mayOmit(importRule, name, files), (allowed) => !allowed)
        )
        const missingPaths = omitted.map(
          (name) => `${where}: missing path "${name}"`
        )
        const missingPatterns = rootPatterns
          .filter((pattern) => !restated.has(pattern))
          .map((pattern) => `${where}: missing pattern ${pattern}`)
        return [...missingPaths, ...missingPatterns]
      })
    )
    const dropped = yield* Effect.forEach(listRules, (rule) =>
      droppedBans(overrides, rule)
    )
    const findings = [...perOverride, ...dropped].flat()
    if (findings.length > 0)
      return yield* new CheckFailed({
        summary:
          "An override's rule options replace the root's and earlier overrides', so it must restate their bans (vite.config.ts):",
        findings,
      })
    yield* Console.log(
      `Checked ${overrides.length} overrides, none drops a ban it must restate.`
    )
  }
)
