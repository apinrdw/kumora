// Fails when an override's no-restricted-imports in the lint block of the
// root vite.config.ts omits a root path or pattern. An override's rule options
// replace the root ones rather than merge, so an override that bans more
// imports must restate the root bans or silently drop them in its files. The
// same holds for a list of bans the first override to set it starts: a later
// override of that rule must restate each ban or be allowed to omit it.
import { Console, Effect, Option, Schema } from "effect"

import { CheckFailed } from "./lib/check.mts"

const rule = "no-restricted-imports"

// Root paths an override may leave out, and the only files it may do so for.
// The bridge and the Workflow runner (packages/server/src/workflow.ts says why
// it reaches it too) are the only modules that may reach cloudflare:workers.
const allowedOmissions: Readonly<Record<string, ReadonlyArray<string>>> = {
  "cloudflare:workers": [
    "packages/server/src/bridge.ts",
    "packages/server/src/workflow.ts",
  ],
}

// Rules whose options are a list of bans, how a ban is named, and the bans a
// later override may leave out, with the only files it may do so for.
const Syntax = Schema.Struct({ selector: Schema.String })
const Property = Schema.Struct({
  object: Schema.String,
  property: Schema.String,
})
const listRules: Readonly<
  Record<string, Readonly<Record<string, ReadonlyArray<string>>>>
> = {
  // TanStack Router's control flow throws redirect(...) and notFound().
  "kumora/restricted-syntax": {
    ThrowStatement: ["apps/web/src/routes/**", "apps/dashboard/src/routes/**"],
  },
  // alchemy's plan and Infisical read the env these write (vite.config.ts).
  "no-restricted-properties": {
    "process.env": [
      "packages/deploy/src/token-swap.ts",
      "packages/deploy/tests/token-swap.test.ts",
    ],
  },
}
const BanList = Schema.TupleWithRest(Schema.Tuple([Schema.String]), [
  Schema.Union([Syntax, Property]),
])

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

// The bans a rule's options list, by name; none when it lists no bans, as "off"
// does.
const listedBans = Effect.fnUntraced(function* (options: unknown) {
  if (!Array.isArray(options)) return []
  const [, ...bans] = yield* Schema.decodeUnknownEffect(BanList)(options)
  return bans.map((ban) =>
    "selector" in ban ? ban.selector : `${ban.object}.${ban.property}`
  )
})

// Each ban that the first override to set `name` lists and a later one drops.
const droppedBans = Effect.fnUntraced(function* (
  overrides: NonNullable<typeof Config.Type.overrides>,
  name: string
) {
  const setting = yield* Effect.forEach(
    overrides.flatMap(({ files, rules }, index) =>
      rules !== undefined && name in rules
        ? [{ files, index, options: rules[name] }]
        : []
    ),
    ({ files, index, options }) =>
      Effect.map(listedBans(options), (bans) => ({ files, index, bans }))
  )
  const [first, ...later] = setting
  return later.flatMap(({ files, index, bans }) =>
    (first?.bans ?? [])
      .filter((ban) => !bans.includes(ban))
      .filter(
        (ban) => !files.every((file) => listRules[name]?.[ban]?.includes(file))
      )
      .map(
        (ban) =>
          `overrides[${index}] (${files.join(", ")}): ${name} drops "${ban}"`
      )
  )
})

export const checkOxlintOverrides = Effect.fn("checkOxlintOverrides")(
  function* (lint: unknown) {
    const config = yield* Schema.decodeUnknownEffect(Config)(lint)
    const [, rootBans] = yield* Schema.decodeUnknownEffect(ImportBans)(
      config.rules?.[rule]
    )
    const overrides = config.overrides ?? []
    const rootPatterns = yield* Effect.forEach(
      rootBans.patterns ?? [],
      describePattern
    )
    const perOverride = yield* Effect.forEach(
      overrides,
      Effect.fnUntraced(function* ({ files, rules }, index) {
        if (rules === undefined || !(rule in rules)) return []
        const where = `overrides[${index}] (${files.join(", ")})`
        const bans = Schema.decodeUnknownOption(ImportBans)(rules[rule])
        if (Option.isNone(bans))
          return [`${where}: sets ${rule} without the root paths and patterns`]
        const [, { paths = [], patterns = [] }] = bans.value
        const names = new Set(paths.map(({ name }) => name))
        const restated = new Set(
          yield* Effect.forEach(patterns, describePattern)
        )
        const missingPaths = (rootBans.paths ?? [])
          .map(({ name }) => name)
          .filter((name) => !names.has(name))
          .filter(
            (name) =>
              !files.every((file) => allowedOmissions[name]?.includes(file))
          )
          .map((name) => `${where}: missing path "${name}"`)
        const missingPatterns = rootPatterns
          .filter((pattern) => !restated.has(pattern))
          .map((pattern) => `${where}: missing pattern ${pattern}`)
        return [...missingPaths, ...missingPatterns]
      })
    )
    const dropped = yield* Effect.forEach(Object.keys(listRules), (name) =>
      droppedBans(overrides, name)
    )
    const findings = [...perOverride, ...dropped].flat()
    if (findings.length > 0)
      return yield* new CheckFailed({
        summary:
          "An override's rule options replace the earlier ones, so it must restate every ban it keeps (vite.config.ts):",
        findings,
      })
    yield* Console.log(
      `Checked ${overrides.length} overrides, each restates the bans it replaces.`
    )
  }
)
