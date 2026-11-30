import type { FullResult, Reporter } from "@playwright/test/reporter"
import { execFileSync } from "node:child_process"
import { statSync } from "node:fs"
import { resolve } from "node:path"

const ROOT = resolve(import.meta.dirname, "../../..")

/** Each file's modification time, by its path from the repo root. */
export type Source = ReadonlyMap<string, number>

// The apps run from source on a dev server, which reloads pages for any file
// it serves: everything git knows or would add under apps/ and packages/, but
// prose, which nothing serves.
const readSource = (): Source =>
  new Map(
    execFileSync(
      "git",
      ["ls-files", "-z", "-co", "--exclude-standard", "apps", "packages"],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 }
    )
      .split("\0")
      .filter((file) => file !== "" && !file.endsWith(".md"))
      .map((file) => [
        file,
        statSync(resolve(ROOT, file), { throwIfNoEntry: false })?.mtimeMs ?? 0,
      ])
  )

/** The files written, added or removed between two readings. */
export const changedBetween = (before: Source, after: Source) =>
  [...new Set([...before.keys(), ...after.keys()])]
    .filter((file) => before.get(file) !== after.get(file))
    .sort()

/** What a failed run prints about the files that changed under it, if any did. */
export const warning = (changed: ReadonlyArray<string>) =>
  changed.length === 0
    ? undefined
    : `e2e: source changed while the suite ran, and the dev server reloads pages for it, so a failure above may come from the edit. Rerun on a still tree before reading it:\n${changed
        .slice(0, 10)
        .map((file) => `  ${file}`)
        .join(
          "\n"
        )}${changed.length > 10 ? `\n  and ${changed.length - 10} more` : ""}`

/**
 * Says on a failed run that the source changed under it: an edit 14 s into a
 * run once failed a test on a blank page title and left 54 tests unrun.
 */
export default class SourceChanges implements Reporter {
  // Read when the config loads its reporters, before the servers start.
  private readonly before = readSource()

  onEnd({ status }: FullResult) {
    if (status === "passed") return
    const text = warning(changedBetween(this.before, readSource()))
    if (text !== undefined) console.error(text)
  }

  printsToStdio() {
    return false
  }
}
