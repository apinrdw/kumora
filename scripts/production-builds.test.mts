import { assert, describe, it } from "@effect/vitest"
import { Array as Arr, DateTime, Effect, Fiber } from "effect"
import { TestClock, TestConsole } from "effect/testing"

import { CheckFailed } from "./lib/check.mts"
import { recordingSpawner } from "./lib/testing.mts"
import { awaitProductionBuilds } from "./production-builds.mts"

const published = DateTime.makeUnsafe("2026-12-24T09:39:12Z")

// One check run of an app's build, as GitHub's API answers it.
const build = (
  started_at: string | null,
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
const queued = build(null, "queued")
const running = build("2026-12-24T09:40:21Z", "in_progress")
const retrying = build("2026-12-24T11:36:07Z", "in_progress")
const retried = build("2026-12-24T11:36:07Z", "completed", "success")
const failedAgain = build("2026-12-24T11:36:07Z", "completed", "failure")
// Another branch's, pushed at the Release's commit the day after.
const preview = build("2026-12-25T09:40:21Z", "completed", "failure")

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
          dashboard: [
            [staging],
            [queued, staging],
            [running, staging],
            [passed],
          ],
        }),
        "passes"
      )
      const log = (yield* TestConsole.logLines).join("\n")
      assert.include(log, "c0ffee")
      assert.include(log, `dashboard: success (${passed.html_url})`)
    })
  )

  it.effect("waits for a build in the queue, listed yet or not", () =>
    Effect.gen(function* () {
      for (const inQueue of [
        // 9 minutes of polls.
        Array.from({ length: 36 }, () => [staging]),
        // Longer than a read that fails is tried again.
        Array.from({ length: 8 }, () => [queued, staging]),
      ])
        assert.strictEqual(
          yield* awaited({
            web: [[passed]],
            dashboard: [...inQueue, [passed, staging]],
          }),
          "passes"
        )
    })
  )

  it.effect("fails naming the build that failed last, and its page", () =>
    Effect.gen(function* () {
      for (const [dashboard, last] of [
        [[failed, staging], failed],
        [[failed, failedAgain, staging], failedAgain],
        // Until 15 December 2026 a build's first check run never ended.
        [[build("2026-12-24T09:39:50Z", "in_progress"), failed], failed],
      ] as const)
        for (const order of [dashboard, Arr.reverse(dashboard)])
          assert.deepStrictEqual(
            yield* awaited({
              web: [[passed, staging]],
              dashboard: [[running, staging], order],
            }),
            [`dashboard: failure (${last.html_url})`]
          )
    })
  )

  it.effect("waits for a build that is being retried", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* awaited({
          web: [[passed]],
          dashboard: [
            [failed, queued, staging],
            [retrying, failed, staging],
            [retried, failed, staging],
          ],
        }),
        "passes"
      )
    })
  )

  it.effect("sees a retry that starts while the other app still builds", () =>
    Effect.gen(function* () {
      const dashboard = [
        [failed, staging],
        [retrying, failed, staging],
        [retried, failed, staging],
      ]
      // The other app's build ends before the retry does, or after it.
      for (const polls of [1, 6])
        assert.strictEqual(
          yield* awaited({
            web: [...Array.from({ length: polls }, () => [running]), [passed]],
            dashboard,
          }),
          "passes"
        )
    })
  )

  it.effect(
    "takes the build that passed, whatever else ran, in any order",
    () =>
      Effect.gen(function* () {
        for (const dashboard of [
          [retried, failed, staging],
          [preview, passed, staging],
          [preview, retried, failed, staging],
        ])
          for (const order of [dashboard, Arr.reverse(dashboard)])
            assert.strictEqual(
              yield* awaited({ web: [[passed]], dashboard: [order] }),
              "passes"
            )
      })
  )

  it.effect("fails on a build that never starts, or never ends", () =>
    Effect.gen(function* () {
      for (const [dashboard, state] of [
        [running, "in_progress"],
        [queued, "queued"],
      ] as const)
        assert.deepStrictEqual(
          yield* awaited({
            web: [[staging]],
            dashboard: [[dashboard, staging]],
          }),
          [
            "web: no build started",
            `dashboard: still ${state} (${dashboard.html_url})`,
          ]
        )
      assert.deepStrictEqual(
        yield* awaited({
          // One that starts after 10 minutes of polls.
          web: [...Array.from({ length: 41 }, () => [staging]), [passed]],
          dashboard: [[passed]],
        }),
        ["web: no build started"]
      )
    })
  )
})
