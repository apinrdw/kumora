import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, Fiber, FileSystem, Path } from "effect"
import { TestClock } from "effect/testing"
import { HttpClient, HttpClientResponse } from "effect/http"

import { judgeRuleList } from "./idx-rule-list.mts"

// The decrees in force when the sample was saved.
const current = {
  "II-A": "Kep-00186/BEI/12-2026",
  "II-X": "Kep-00140/BEI/09-2026",
}

// IDX's answer to a GitHub runner on 2026-12-31.
const saved = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  return yield* fs.readFileString(
    path.join(import.meta.dirname, "fixtures/idx-rule-list.json")
  )
})

// What the check says of `body`, and the requests it made for it.
const judge = Effect.fnUntraced(function* (
  decrees: Readonly<Record<string, string>>,
  body: string,
  init: ResponseInit = { headers: { "content-type": "application/json" } }
) {
  const asked: Array<string> = []
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      asked.push(request.url)
      return HttpClientResponse.fromWeb(request, new Response(body, init))
    })
  )
  const verdict = yield* judgeRuleList(decrees).pipe(
    Effect.match({ onSuccess: () => "passed", onFailure: String }),
    Effect.provideService(HttpClient.HttpClient, client)
  )
  assert.lengthOf(asked, 1, "one request, never a second try")
  return verdict
})

const listing = (...numbers: ReadonlyArray<string>) =>
  JSON.stringify(
    numbers.map((NumberOfDecree) => ({
      NumberOfDecree,
      Description: "Peraturan",
      Attachment: "https://www.idx.co.id/Media/a/b.pdf",
    }))
  )

const unknown = "whether a newer decree is out is not known"

layer(NodeServices.layer)("judgeRuleList", (it) => {
  it.effect("passes when the saved list holds nothing newer", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* judge(current, yield* saved), "passed")
    })
  )

  it.effect("names the decree that replaced the one in the code", () =>
    Effect.gen(function* () {
      const verdict = yield* judge(
        { ...current, "II-A": "Kep-00158/BEI/10-2026" },
        yield* saved
      )
      assert.include(verdict, "II-A Kep-00186/BEI/12-2026")
      assert.include(verdict, "the code follows Kep-00158/BEI/10-2026")
      assert.notInclude(verdict, "II-X")
    })
  )

  it.effect("orders decrees by year, then month, then number", () =>
    Effect.gen(function* () {
      const newer = [
        "Kep-00001/BEI/01-2027",
        "Kep-00002/BEI/01-2027",
        "Kep-00187/BEI/12-2026",
      ]
      for (const decree of newer) {
        const verdict = yield* judge(
          current,
          listing(
            "II-X Kep-00140/BEI/09-2026",
            "II-A Kep-00186/BEI/12-2026",
            `II-A ${decree}`
          )
        )
        assert.include(verdict, decree)
      }
    })
  )

  it.effect("leaves another rule's newer decree alone", () =>
    Effect.gen(function* () {
      const verdict = yield* judge(
        current,
        listing(
          "II-C Kep-00001/BEI/01-2027",
          "II-X Kep-00140/BEI/09-2026",
          "II-A Kep-00186/BEI/12-2026"
        )
      )
      assert.strictEqual(verdict, "passed")
    })
  )

  it.effect("fails on a list without the decree in the code", () =>
    Effect.gen(function* () {
      for (const body of [
        "[]",
        listing("II-A Kep-00158/BEI/10-2026", "II-X Kep-00140/BEI/09-2026"),
      ]) {
        const verdict = yield* judge(current, body)
        assert.include(verdict, unknown)
        assert.include(verdict, "II-A Kep-00186/BEI/12-2026")
      }
    })
  )

  it.effect("fails on a decree number it can't read, quoting it", () =>
    Effect.gen(function* () {
      for (const number of [
        "Kep-00001/BEI/01-2027",
        "II-A SK-1/2027",
        "II-A Kep-00001/BEI/13-2027",
      ]) {
        const verdict = yield* judge(
          current,
          listing(
            number,
            "II-A Kep-00186/BEI/12-2026",
            "II-X Kep-00140/BEI/09-2026"
          )
        )
        assert.include(verdict, unknown)
        assert.include(verdict, number)
      }
    })
  )

  it.effect("fails on another layout", () =>
    Effect.gen(function* () {
      for (const body of ['{"data":[]}', '[{"Nomor":"II-A"}]', "null", ""])
        assert.include(yield* judge(current, body), unknown)
    })
  )

  it.effect("fails on an error page or a challenge, with its status", () =>
    Effect.gen(function* () {
      const html = { headers: { "content-type": "text/html" } }
      for (const status of [200, 403, 429, 503]) {
        const verdict = yield* judge(current, "<html>Just a moment...</html>", {
          ...html,
          status,
        })
        assert.include(verdict, unknown)
        assert.include(verdict, `${status}`)
      }
    })
  )

  it.effect("fails on an error status, whatever it carries", () =>
    Effect.gen(function* () {
      const verdict = yield* judge(current, yield* saved, { status: 500 })
      assert.include(verdict, unknown)
      assert.include(verdict, "IDX answered 500")
    })
  )

  it.effect("fails when IDX doesn't answer", () =>
    Effect.gen(function* () {
      const check = yield* judgeRuleList(current).pipe(
        Effect.match({ onSuccess: () => "passed", onFailure: String }),
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.never)
        ),
        Effect.forkChild
      )
      yield* TestClock.adjust("1 minute")
      const verdict = yield* Fiber.join(check)
      assert.include(verdict, unknown)
    })
  )
})
