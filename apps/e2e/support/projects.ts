// Decision: e2e runs on GitHub's free runners; local evidence is video only
// (docs/adr/0024-e2e-runs-on-github-s-free-runners-and-local-evidence-is-video-only.md)

/**
 * The switch a CI job sets to run part of the suite:
 * `E2E_PROJECTS=<project>,<project>`, by the names in playwright.config.ts.
 * .github/workflows/e2e.yml sets it, so change the two together.
 */
export const PROJECTS_SWITCH = "E2E_PROJECTS"

/** The project every other waits on: it signs up the shared accounts. */
const SETUP = "setup"

/**
 * Whether a project only prepares what others read: `setup`, or one named
 * `<what>-setup`, which the projects that read it wait on and which itself
 * waits on no other setup.
 */
export const isSetup = (name: string) =>
  name === SETUP || name.endsWith("-setup")

type Pattern = RegExp | string

interface Project {
  readonly name: string
  readonly dependencies?: ReadonlyArray<string>
  readonly testMatch?: Pattern | ReadonlyArray<Pattern>
  readonly testIgnore?: Pattern | ReadonlyArray<Pattern>
  readonly grepInvert?: RegExp | ReadonlyArray<RegExp>
}

const patterns = <T extends Pattern>(
  value: T | ReadonlyArray<T> | undefined
): ReadonlyArray<T> =>
  value === undefined ? [] : Array.isArray(value) ? value : [value as T]

// Whether a project runs a file under tests/, named as the config's own
// patterns name them: by its file name. A project with no testMatch runs
// every spec it does not ignore.
const runs = (project: Project, file: string) => {
  const hits = (pattern: Pattern) =>
    typeof pattern === "string" ? pattern === file : pattern.test(file)
  const match = patterns(project.testMatch)
  return (
    (match.length === 0 ? file.endsWith(".spec.ts") : match.some(hits)) &&
    !patterns(project.testIgnore).some(hits)
  )
}

// Setup, the kept projects and the setup projects these wait on, in config
// order, each waiting only on those. Dropping the rest is what lets a run cover part of the suite:
// Playwright runs every test of a project another one waits on, even with
// --shard, so a project waiting on chromium would bring all of it along.
const keep = <P extends Project>(
  projects: ReadonlyArray<P>,
  kept: (project: P) => boolean
) => {
  const wanted = projects.filter(kept)
  const waitedOn = wanted.flatMap(({ dependencies = [] }) => dependencies)
  const names = new Set([
    SETUP,
    ...wanted.map(({ name }) => name),
    ...waitedOn.filter(isSetup),
  ])
  return projects
    .filter(({ name }) => names.has(name))
    .map((project) =>
      project.dependencies === undefined
        ? project
        : {
            ...project,
            dependencies: project.dependencies.filter((name) =>
              names.has(name)
            ),
          }
    )
}

/** The named projects and their setup, for a CI job that runs a part of the suite. */
export function onlyProjects<P extends Project>(
  projects: ReadonlyArray<P>,
  named: ReadonlyArray<string>
) {
  const unknown = named.filter(
    (name) => !projects.some((project) => project.name === name)
  )
  if (unknown.length > 0)
    throw new Error(
      `No e2e project is named ${unknown.join(", ")}. Name projects from playwright.config.ts, comma-separated.`
    )
  return keep(projects, ({ name }) => named.includes(name))
}

/**
 * The projects that run the picked files, each narrowed to its picked files,
 * and their setup whole, for an evidence run's video of them alone.
 */
export function onlyFiles<P extends Project>(
  projects: ReadonlyArray<P>,
  files: ReadonlyArray<string>
) {
  const own = (project: P) => files.filter((file) => runs(project, file))
  return keep(projects, (project) => own(project).length > 0).map((project) =>
    isSetup(project.name) ? project : { ...project, testMatch: own(project) }
  )
}

// Matches the tests a title doesn't. The title is read as Playwright's `-g`
// reads one: a case-insensitive pattern, or `/<pattern>/` with flags of its own.
const unlike = (title: string) => {
  const [, source = title, flags = "i"] = /^\/(.*)\/([gi]*)$/.exec(title) ?? []
  // Alone first, so a title that is no pattern throws: `a)|(b` would be one
  // inside the brackets.
  const pattern = new RegExp(source, flags)
  return new RegExp(`^(?!.*(?:${pattern.source}))`, flags)
}

/**
 * The projects, each narrowed to its tests that match a title, and their setup
 * whole. `-g` alone leaves a project that another one waits on whole, so a
 * title of Investor Tides ran every chromium spec picked beside it
 * (apinrdw/kumora#1365).
 */
export function onlyTitled<P extends Project>(
  projects: ReadonlyArray<P>,
  title: string
) {
  const others = unlike(title)
  return projects.map((project) =>
    isSetup(project.name)
      ? project
      : // Beside the project's own, which keeps its tagged tests in or out.
        { ...project, grepInvert: [...patterns(project.grepInvert), others] }
  )
}
