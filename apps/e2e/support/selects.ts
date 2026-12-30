interface Filters {
  readonly name?: string
  readonly grep?: RegExp | ReadonlyArray<RegExp>
  readonly grepInvert?: RegExp | ReadonlyArray<RegExp>
}

/**
 * Whether a project's own patterns let a test run, by Playwright's rule: they
 * are matched against the project's name, the test's file, its titles and its
 * tags, joined by spaces. For the tests of what the config selects.
 */
export const selects = (
  { name = "", grep = /.*/, grepInvert = [] }: Filters,
  test: string
) => {
  const hits = (patterns: RegExp | ReadonlyArray<RegExp>) =>
    [patterns].flat().some((pattern) => pattern.test(`${name} ${test}`))
  return hits(grep) && !hits(grepInvert)
}
