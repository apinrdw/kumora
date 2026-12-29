import { assert, describe, it } from "@effect/vitest"
import { Effect, Fiber } from "effect"
import { TestClock, TestConsole } from "effect/testing"

import { CheckFailed } from "./lib/check.mts"
import { recordingSpawner } from "./lib/testing.mts"
import { awaitProductionBuilds } from "./production-builds.mts"

const published = "2026-12-24T09:39:12Z"

// One check run of an app's build, as GitHub's API answers it.
const build = (
  started_at: string,
  status: string,
  conclusion: string | null = null
) => ({
  status,
  conclusion,
  started_at,
  html_url: `https://example.com/${started_at}`,
})
type Build = ReturnType<typeof build>

// Staging built the same commit before the Release, under the same names.
const staging = build("2026-12-24T09:25:31Z", "completed", "success")
const passed = build("2026-12-24T09:40:21Z", "completed", "success")
const failed = build("2026-12-24T09:40:21Z", "completed", "failure")
const running = build("2026-12-24T09:40:21Z", "in_progress")
const retried = build("2026-12-24T11:36:07Z", "completed", "success")

// Answers each app's polls with the next of its lists, then keeps the last.
const awaited = Effect.fnUntraced(function* (
  polls: Readonly<
    Record<"web" | "dashboard", ReadonlyArray<ReadonlyArray<Build>>>
  >
) {
  const asked = { web: 0, dashboard: 0 }
  const spawner = recordingSpawner(({ args }) => {
    const line = args.map(String).join(" ")
    const app = (["web", "dashboard"] as const).find((name) =>
      line.includes(
        `/commits/c0ffee/check-runs?check_name=Workers%20Builds%3A%20kumora-${name}-builds&filter=all`
      )
    )
    if (app === undefined) return { exitCode: 1, stderr: `not faked: ${line}` }
    const lists = polls[app]
    const check_runs = lists[Math.min(asked[app]++, lists.length - 1)]
    return { stdout: JSON.stringify({ check_runs }) }
  })
  const fiber = yield* Effect.forkChild(
    Effect.result(awaitProductionBuilds("/repo", "c0ffee", published)).pipe(
      Effect.provide(spawner.layer)
    )
  )
  yield* TestClock.adjust("1 hour")
  const result = yield* Fiber.join(fiber)
  if (result._tag === "Success") return "passes"
  assert.instanceOf(result.failure, CheckFailed)
  return result.failure.findings
})

describe("awaitProductionBuilds", () => {
  it.effect("passes once both apps' builds of the Release passed", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* awaited({
          web: [[staging], [running, staging], [passed, staging]],
          dashboard: [[staging], [staging], [running, staging], [passed]],
        }),
        "passes"
      )
      assert.include((yield* TestConsole.logLines).join("\n"), "c0ffee")
    })
  )

  it.effect("fails naming the build that failed, and its page", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* awaited({
          web: [[passed, staging]],
          dashboard: [
            [running, staging],
            [failed, staging],
          ],
        }),
        [`dashboard: failure (${failed.html_url})`]
      )
    })
  )

  it.effect("takes a retried build's result, whatever the order", () =>
    Effect.gen(function* () {
      for (const dashboard of [
        [retried, failed, staging],
        [staging, failed, retried],
      ])
        assert.strictEqual(
          yield* awaited({ web: [[passed]], dashboard: [dashboard] }),
          "passes"
        )
    })
  )

  it.effect("fails on a build that never starts, or never ends", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* awaited({
          web: [[staging]],
          dashboard: [[running, staging]],
        }),
        [
          "web: no build started",
          `dashboard: still in_progress (${running.html_url})`,
        ]
      )
    })
  )
})
