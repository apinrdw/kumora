// Fails when a page of the dashboard starts with a module it was split from.
// One import is enough to bring such a module back, and nothing on the page
// shows it. The list names modules, not sizes: a size limit would be raised by
// each feature, and wouldn't say what to look at. The sizes are printed only.
//
// A module that no page loads any more fails too, since a rule that names a
// file nobody has would pass for ever.
import { Console, Effect } from "effect"

import { CheckFailed } from "./lib/check.mts"

const dashboard = "apps/dashboard/src"
const routes = `${dashboard}/routes/`

// One JavaScript file of the client build. A module is its path from the repo
// root, with its query: the router splits a route's file into the part it reads
// first and late parts (`?tsr-split=component`), which are modules apart.
export interface ClientFile {
  readonly name: string
  readonly isEntry: boolean
  // The route whose component, or other late part, the file starts.
  readonly route: string | undefined
  readonly gzipBytes: number
  // The files it imports at once; a late `import()` is not among them.
  readonly imports: ReadonlyArray<string>
  readonly modules: ReadonlyArray<string>
}

export interface ClientBuild {
  readonly files: ReadonlyArray<ClientFile>
  // By module, those that import it, the ones that leave no code included.
  readonly importers: ReadonlyMap<string, ReadonlyArray<string>>
}

interface PageRule {
  readonly page: string
  // Left out for the entry, which every page loads, signed out ones too.
  readonly route?: string
  // Repo paths of modules, and names of packages.
  readonly keepOut: ReadonlyArray<string>
}

// Add a line when a change takes a module out of a page's start.
export const pageRules: ReadonlyArray<PageRule> = [
  {
    page: "The entry",
    keepOut: [
      "sonner",
      `${dashboard}/lib/bubbles.ts`,
      `${dashboard}/lib/broker-inventory.ts`,
      `${dashboard}/lib/market-strip.ts`,
      `${dashboard}/lib/investor-harbor-graph.ts`,
      `${dashboard}/lib/disclosure-run-log.ts`,
    ],
  },
  {
    page: "Market Summary",
    route: `${routes}_app/market-summary.tsx`,
    // Market Ocean's day view.
    keepOut: [`${dashboard}/components/market-live/selected-code-day.tsx`],
  },
  {
    page: "The Stock page",
    route: `${routes}_app/stocks.$code.tsx`,
    keepOut: ["@tanstack/charts"],
  },
]

const correctList = "Correct the list in scripts/page-modules.mts."

// What a page loads before it is drawn: the entry, the page's own files, those
// of the layouts around it, and all they import. No route means the entry
// alone.
const startOf = Effect.fnUntraced(function* (
  { files }: ClientBuild,
  route: string | undefined
) {
  const byName = new Map(files.map((file) => [file.name, file]))
  const loaded = new Set(
    files.filter(
      (file) =>
        file.isEntry ||
        (route !== undefined &&
          file.route !== undefined &&
          (file.route === route ||
            [".", "/"].some((next) =>
              route.startsWith(file.route?.replace(/\.tsx$/, next) as string)
            )))
    )
  )
  // A Set hands out what is added while it is read.
  for (const file of loaded)
    for (const name of file.imports) {
      const imported = byName.get(name)
      if (imported !== undefined) loaded.add(imported)
    }
  return [...loaded]
})

const printSizes = Effect.fnUntraced(function* (build: ClientBuild) {
  const pages = new Set(
    build.files.flatMap(({ route }) => (route === undefined ? [] : [route]))
  )
  yield* Console.log(
    "JavaScript each dashboard page starts with (gzip), printed only:"
  )
  for (const route of [undefined, ...[...pages].sort()]) {
    const start = yield* startOf(build, route)
    const bytes = start.reduce((sum, { gzipBytes }) => sum + gzipBytes, 0)
    const size = (bytes / 1000).toFixed(1).padStart(8)
    yield* Console.log(
      `${size} KB  ${route?.replace(routes, "") ?? "the entry"}`
    )
  }
})

// Which modules a list entry stands for: one file, or all of a package's.
const modulesOf = Effect.fnUntraced(function* (
  modules: Iterable<string>,
  listed: string
) {
  return [...modules].filter(
    (module) => module === listed || module.includes(`node_modules/${listed}/`)
  )
})

const breach = Effect.fnUntraced(function* (
  build: ClientBuild,
  { page, route }: PageRule,
  listed: string
) {
  const start = yield* startOf(build, route)
  const loaded = new Set(start.flatMap(({ modules }) => modules))
  if ((yield* modulesOf(loaded, listed)).length === 0) return []
  const own = yield* modulesOf(build.importers.keys(), listed)
  const importers = new Set(
    own
      .flatMap((module) => build.importers.get(module) ?? [])
      .filter((module) => loaded.has(module) && !own.includes(module))
      .map((module) => module.replace(/\?.*$/, ""))
  )
  const by =
    importers.size === 0 ? "" : `, imported by ${[...importers].join(", ")}`
  return [`${page} loads ${listed}${by}`]
})

const missingPage = Effect.fnUntraced(function* (
  { files }: ClientBuild,
  { page, route }: PageRule
) {
  if (route === undefined)
    return files.some(({ isEntry }) => isEntry)
      ? []
      : ["The client build has no entry file."]
  return files.some((file) => file.route === route)
    ? []
    : [
        `The client build has no file for ${page} (${route}). Was its route renamed, moved or deleted? ${correctList}`,
      ]
})

export const checkPageModules = Effect.fn("checkPageModules")(function* (
  build: ClientBuild,
  rules: ReadonlyArray<PageRule>
) {
  yield* printSizes(build)
  const built = build.files.flatMap(({ modules }) => modules)
  const listed = [...new Set(rules.flatMap(({ keepOut }) => keepOut))]
  const findings: Array<string> = []
  for (const module of listed)
    if ((yield* modulesOf(built, module)).length === 0)
      findings.push(
        `${module} is in no file of the client build. Was it renamed, moved or deleted? ${correctList}`
      )
  for (const rule of rules) {
    findings.push(...(yield* missingPage(build, rule)))
    for (const module of rule.keepOut)
      findings.push(...(yield* breach(build, rule, module)))
  }
  if (findings.length > 0)
    return yield* new CheckFailed({
      summary:
        "A dashboard page must not start with a module it was split from (scripts/page-modules.mts). Import it from a late file, or move what the page needs out of it.",
      findings,
    })
  yield* Console.log(
    `${listed.length} modules stay out of the pages that don't need them.`
  )
})
