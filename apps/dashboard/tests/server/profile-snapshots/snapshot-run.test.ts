// The weekly profile snapshot run over a fake IDX: which lists it stores,
// what it says it did, and how it stops.
import { assert, describe, it } from "@effect/vitest"
import { StepFailed, type WorkflowSteps } from "@workspace/server"
import { Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"

import type { ArchiveDb } from "@/server/archive/archive-db"
import { RunId } from "@/server/archive/run"
import {
  COMPANIES_PER_STEP,
  MAX_CONSECUTIVE_FAILURES,
  profileSnapshotRun,
} from "@/server/profile-snapshots/snapshot-run"
import { MAX_PROFILES } from "@/server/sectors/sync"
import type { HttpClient } from "effect/http"

import { localSteps } from "../archive/local-steps.ts"
import {
  type MemoryArchiveDb,
  memoryArchiveDb,
} from "../archive/memory-archive-db.ts"
import { storedRun } from "../archive/runs.ts"
import { codes } from "../sectors/fake-idx.ts"
import { challenge, detail, director, fakeIdx, PRIVATE } from "./fake-idx.ts"

const SNAPSHOT_RUN = {
  archive: "shareholding",
  runKind: "profile-snapshot",
} as const

const WEEK_1 = new Date("2026-12-04T18:05:00Z")
const WEEK_2 = new Date("2026-12-11T18:05:00Z")
const WEEK_3 = new Date("2026-12-18T18:05:00Z")

type Steps = WorkflowSteps<ArchiveDb | HttpClient.HttpClient>

// `effect` with the test clock moved on a second at a time until it ends.
const ticking = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect)
    while (fiber.pollUnsafe() === undefined) {
      yield* TestClock.adjust("1 second")
      yield* TestClock.withLive(Effect.sleep(0))
    }
    return yield* Fiber.join(fiber)
  })

const world = (...listed: ReadonlyArray<string>) => {
  const idx = fakeIdx(...listed)
  const db = memoryArchiveDb()
  const steps: Steps = localSteps(Layer.merge(idx.layer, db.layer))
  const run = (startedAt = WEEK_1, through: Steps = steps) =>
    TestClock.setTime(startedAt.getTime()).pipe(
      Effect.andThen(
        ticking(
          profileSnapshotRun(through, {
            id: RunId.make(`cron-${startedAt.toISOString().slice(0, 10)}`),
            trigger: "cron",
            startedAt,
          })
        )
      )
    )
  return { idx, db, steps, run }
}

// `code`'s stored versions of `list`, oldest first.
const versions = (db: MemoryArchiveDb, code: string, list: string) =>
  db.database
    .prepare(
      "SELECT first_seen_at, last_seen_at, rows FROM profile_list WHERE stock_code = ? AND list = ? ORDER BY first_seen_at"
    )
    .all(code, list)
    .map(({ first_seen_at, last_seen_at, rows }) => ({
      first: String(first_seen_at).slice(0, 10),
      last: String(last_seen_at).slice(0, 10),
      rows: JSON.parse(String(rows)) as ReadonlyArray<Record<string, unknown>>,
    }))

const names = (db: MemoryArchiveDb, code: string, list: string) =>
  versions(db, code, list).map(({ rows }) => rows.map(({ Nama }) => Nama))

const seen = (db: MemoryArchiveDb, code: string, list: string) =>
  versions(db, code, list).map(({ first, last }) => [first, last])

const runRecord = (db: MemoryArchiveDb, id: string) =>
  storedRun(db, SNAPSHOT_RUN, id)

describe("a profile snapshot run", () => {
  it.effect("keeps each company's lists and listing as published", () => {
    const { db, run } = world("BYAN", "AADI")
    return Effect.gen(function* () {
      const result = yield* run()
      assert.deepInclude(result, {
        outcome: "complete",
        companies: 2,
        changed: 2,
        unchanged: 0,
        failures: [],
        kept: [],
        error: null,
      })
      assert.deepStrictEqual<unknown>(
        runRecord(db, "cron-2026-12-04"),
        JSON.parse(JSON.stringify(result))
      )
      const read = (list: string) => versions(db, "BYAN", list)[0]?.rows
      assert.deepStrictEqual<unknown>(read("directors"), [
        {
          Nama: "Dato' Dr. Low Tuck Kwong",
          Jabatan: "DIREKTUR UTAMA",
          Afiliasi: true,
        },
        { Nama: "Jenny Quantero", Jabatan: "DIREKTUR", Afiliasi: true },
      ])
      assert.deepStrictEqual<unknown>(read("commissioners"), [
        { Nama: "Edwin Soeryadjaya", Jabatan: "KOMISARIS", Independen: false },
      ])
      assert.deepStrictEqual<unknown>(read("shareholders"), [
        {
          Nama: "DATO'            DR LOW TUCK KWONG",
          Kategori: "Direksi",
          Jumlah: 2766667800,
          Persentase: 8.3,
          Pengendali: true,
        },
      ])
      assert.deepStrictEqual<unknown>(read("subsidiaries"), [
        {
          Nama: "PT Kreasi Jasa Persada\r\n",
          Persentase: 100,
          BidangUsaha:
            "Aktivitas penunjang pertambangan dan penggalian lainnya\r\n",
          Lokasi: "Jakarta",
          JumlahAset: 222532,
          MataUang: "USD",
          Satuan: "RIBUAN",
          StatusOperasi: "Belum",
          TahunKomersil: "",
        },
      ])
      assert.deepStrictEqual<unknown>(read("listing"), [
        {
          KodeEmiten: "BYAN",
          NamaEmiten: "PT BYAN Tbk",
          PapanPencatatan: "Utama",
          TanggalPencatatan: "2024-12-05T00:00:00",
        },
      ])
      assert.deepStrictEqual(seen(db, "BYAN", "directors"), [
        ["2026-12-04", "2026-12-04"],
      ])
    })
  })

  it.effect(
    "stores no contact, secretary, address, tax, committee, auditor or dividend field, even from a profile it can't read",
    () => {
      const { idx, db, run } = world("AADI", "BBCA")
      // A profile whose contact text sits where a list belongs.
      idx.details.set("BBCA", {
        ...detail("BBCA"),
        Direktur: `${PRIVATE} text`,
        Komisaris: [{ Nama: { Telepon: PRIVATE } }],
      })
      return Effect.gen(function* () {
        const result = yield* run()
        assert.deepStrictEqual(result.failures, [
          {
            code: "BBCA",
            message: "IDX's profile no longer matches its Schema",
          },
        ] as unknown)
        const stored = db.statements.flatMap(({ params }) => params)
        assert.isTrue(stored.includes("AADI"))
        assert.notInclude(JSON.stringify(stored), PRIVATE)
        assert.notInclude(JSON.stringify(result), PRIVATE)
      })
    }
  )

  it.effect(
    "moves an unchanged list's last-seen date on, whatever its order",
    () => {
      const { idx, db, run } = world("AADI")
      return Effect.gen(function* () {
        yield* run(WEEK_1)
        const { Direktur } = detail("AADI")
        idx.details.set("AADI", {
          ...detail("AADI"),
          Direktur: [...Direktur].reverse(),
        })
        const result = yield* run(WEEK_2)
        assert.deepInclude(result, {
          outcome: "complete",
          changed: 0,
          unchanged: 1,
        })
        for (const list of ["directors", "shareholders", "listing"])
          assert.deepStrictEqual(seen(db, "AADI", list), [
            ["2026-12-04", "2026-12-11"],
          ])
      })
    }
  )

  it.effect(
    "stores only the list that changed, and a return to an old one anew",
    () => {
      const { idx, db, run } = world("AADI")
      return Effect.gen(function* () {
        yield* run(WEEK_1)
        idx.details.set("AADI", {
          ...detail("AADI"),
          Direktur: [director("Jenny Quantero")],
        })
        assert.deepInclude(yield* run(WEEK_2), { changed: 1, unchanged: 0 })
        idx.details.delete("AADI")
        yield* run(WEEK_3)
        assert.deepStrictEqual(seen(db, "AADI", "directors"), [
          ["2026-12-04", "2026-12-04"],
          ["2026-12-11", "2026-12-11"],
          ["2026-12-18", "2026-12-18"],
        ])
        assert.deepStrictEqual<unknown>(names(db, "AADI", "directors")[1], [
          "Jenny Quantero",
        ])
        assert.deepStrictEqual(seen(db, "AADI", "commissioners"), [
          ["2026-12-04", "2026-12-18"],
        ])
      })
    }
  )

  it.effect("keeps a list that comes back empty, and reports it", () => {
    const { idx, db, run } = world("AADI", "BBCA")
    // BBCA never had subsidiaries: empty stays empty, and isn't reported.
    idx.details.set("BBCA", { ...detail("BBCA"), AnakPerusahaan: [] })
    return Effect.gen(function* () {
      yield* run(WEEK_1)
      idx.details.set("AADI", {
        ...detail("AADI"),
        Direktur: [],
        PemegangSaham: null,
      })
      const result = yield* run(WEEK_2)
      assert.deepInclude(result, {
        outcome: "partial",
        changed: 0,
        unchanged: 2,
        failures: [],
      })
      assert.deepStrictEqual(result.kept, [
        { code: "AADI", lists: ["directors", "shareholders"] },
      ] as unknown)
      for (const list of ["directors", "shareholders"])
        assert.deepStrictEqual(seen(db, "AADI", list), [
          ["2026-12-04", "2026-12-04"],
        ])
      assert.deepStrictEqual(seen(db, "BBCA", "subsidiaries"), [
        ["2026-12-04", "2026-12-11"],
      ])
      // Back with its rows, it is the version it was.
      idx.details.delete("AADI")
      assert.deepInclude(yield* run(WEEK_3), {
        outcome: "complete",
        changed: 0,
      })
      assert.deepStrictEqual(seen(db, "AADI", "directors"), [
        ["2026-12-04", "2026-12-18"],
      ])
    })
  })

  it.effect(
    "leaves a company that fails at its last copy, and reads it next run",
    () => {
      const { idx, db, run } = world(
        "AADI",
        "BBCA",
        "CUAN",
        "DSSA",
        "EMAS",
        "FISH",
        "GOTO"
      )
      return Effect.gen(function* () {
        yield* run(WEEK_1)
        idx.answers.set(
          "AADI",
          () =>
            new Response("<html>Server Error</html>", {
              status: 500,
              headers: { "content-type": "text/html" },
            })
        )
        idx.answers.set("BBCA", () => new Response("not JSON"))
        idx.answers.set("CUAN", () => Response.json(detail("BYAN")))
        idx.answers.set("DSSA", () => new Response("x".repeat(1_000_001)))
        idx.stuck.add("EMAS")
        idx.unreachable.add("FISH")
        const result = yield* run(WEEK_2)
        assert.deepInclude(result, {
          outcome: "partial",
          companies: 7,
          unchanged: 1,
          error: null,
        })
        assert.deepStrictEqual(
          result.failures.map(({ code, message }) => `${code}: ${message}`),
          [
            "AADI: IDX answered 500",
            "BBCA: IDX's profile no longer matches its Schema",
            "CUAN: IDX's answer isn't its profile",
            "DSSA: IDX's profile is over 1000000 bytes",
            "EMAS: IDX didn't answer in 30 seconds",
            "FISH: IDX couldn't be reached",
          ]
        )
        assert.deepStrictEqual(seen(db, "AADI", "directors"), [
          ["2026-12-04", "2026-12-04"],
        ])
        idx.answers.clear()
        idx.stuck.clear()
        idx.unreachable.clear()
        assert.deepInclude(yield* run(WEEK_3), {
          outcome: "complete",
          unchanged: 7,
        })
        assert.deepStrictEqual(seen(db, "AADI", "directors"), [
          ["2026-12-04", "2026-12-18"],
        ])
      })
    }
  )

  it.effect("sends its requests one at a time, at least a second apart", () => {
    const listed = codes(COMPANIES_PER_STEP + 5)
    const { idx, run } = world(...listed)
    return Effect.gen(function* () {
      yield* run()
      assert.deepStrictEqual(
        idx.requests.map(({ code }) => code),
        listed
      )
      const times = [WEEK_1.getTime(), ...idx.requests.map(({ at }) => at)]
      times
        .slice(1)
        .forEach((at, index) =>
          assert.isAtLeast(at - (times[index] ?? at), 1000)
        )
    })
  })

  for (const [what, answer] of [
    ["a 403", () => new Response("Forbidden", { status: 403 })],
    ["a challenge page with a 403", () => challenge(403)],
    ["a challenge page with a 503", () => challenge(503)],
    ["a page in place of JSON", () => challenge(200)],
    [
      "a challenge by its header",
      () =>
        new Response("", {
          status: 503,
          headers: { "cf-mitigated": "challenge" },
        }),
    ],
    ["a 429", () => new Response("", { status: 429 })],
  ] as const)
    it.effect(`ends at once on ${what}, keeping what it stored`, () => {
      const { idx, db, run } = world("AADI", "BBCA", "CUAN")
      idx.answers.set("BBCA", answer)
      return Effect.gen(function* () {
        const result = yield* run()
        assert.deepStrictEqual(
          idx.requests.map(({ code }) => code),
          ["AADI", "BBCA"]
        )
        assert.deepInclude(result, {
          outcome: "failed",
          companies: 3,
          changed: 1,
        })
        assert.match(result.error ?? "", /^Refused at BBCA: /)
        assert.deepInclude(runRecord(db, "cron-2026-12-04"), {
          outcome: "failed",
          error: result.error,
        })
        assert.lengthOf(versions(db, "AADI", "directors"), 1)
        assert.lengthOf(versions(db, "BBCA", "directors"), 0)
      })
    })

  it.effect("asks for no profile when IDX refuses its list of codes", () => {
    const { idx, db, run } = world("AADI")
    idx.list = () => challenge(403)
    return Effect.gen(function* () {
      const failed = yield* Effect.flip(run())
      assert.include(failed.message, "403")
      assert.deepStrictEqual(idx.requests, [])
      assert.deepInclude(runRecord(db, "cron-2026-12-04"), {
        outcome: "failed",
        error: failed.message,
      })
    })
  })

  it.effect("fails when IDX lists no code", () => {
    const { run } = world()
    return Effect.gen(function* () {
      assert.include((yield* Effect.flip(run())).message, "lists 0")
    })
  })

  it.effect(
    "ends after a set number of failures in a row, across steps",
    () => {
      const listed = codes(COMPANIES_PER_STEP * 2)
      const { idx, run } = world(...listed)
      const down = (from: number, count: number) =>
        listed
          .slice(from, from + count)
          .forEach((code) =>
            idx.answers.set(code, () => new Response("", { status: 500 }))
          )
      // One fewer than the limit, then one read, resets the count.
      down(0, MAX_CONSECUTIVE_FAILURES - 1)
      down(COMPANIES_PER_STEP - 4, MAX_CONSECUTIVE_FAILURES)
      return Effect.gen(function* () {
        const result = yield* run()
        const last = COMPANIES_PER_STEP - 4 + MAX_CONSECUTIVE_FAILURES
        assert.strictEqual(idx.requests.length, last)
        assert.deepInclude(result, { outcome: "failed" })
        assert.lengthOf(result.failures, 2 * MAX_CONSECUTIVE_FAILURES - 1)
        assert.include(
          result.error ?? "",
          `${MAX_CONSECUTIVE_FAILURES} companies failed in a row, the last ${listed[last - 1]}`
        )
      })
    }
  )

  it.effect("resumes at the step it was stopped in", () => {
    const listed = codes(COMPANIES_PER_STEP * 2 + 1)
    const { idx, steps, run } = world(...listed)
    const finished = new Map<string, unknown>()
    let restarts = 0
    // Steps as the runtime replays them: a finished one answers its result,
    // and the Worker restarts once before the second `read:` step.
    const replayed: Steps = {
      do: (name, effect, config) => {
        if (finished.has(name))
          return Effect.succeed(finished.get(name) as never)
        if (name === "read:1" && restarts++ === 0)
          return Effect.die(new Error("the Worker restarted"))
        return Effect.tap(steps.do(name, effect, config), (value) =>
          Effect.sync(() => finished.set(name, value))
        )
      },
    }
    return Effect.gen(function* () {
      yield* Effect.exit(run(WEEK_1, replayed))
      assert.lengthOf(idx.requests, COMPANIES_PER_STEP)
      const result = yield* run(WEEK_1, replayed)
      assert.deepStrictEqual(
        idx.requests.map(({ code }) => code),
        listed
      )
      assert.deepInclude(result, {
        outcome: "complete",
        changed: listed.length,
        unchanged: 0,
      })
    })
  })

  it.effect(
    "asks nothing twice, and counts the same, when a step is tried again",
    () => {
      const { idx, db, run } = world("AADI", "BBCA", "CUAN")
      idx.details.set("AADI", { ...detail("AADI"), Komisaris: [] })
      return Effect.gen(function* () {
        yield* run(WEEK_1)
        idx.requests.length = 0
        // AADI: a list changed, and another now empty.
        idx.details.set("AADI", {
          ...detail("AADI"),
          Direktur: [],
        })
        // The batch that stores CUAN fails once.
        let failed = false
        let stores = 0
        db.failBatch = (sql) => {
          if (failed || !sql.some((each) => each.includes("profile_read (")))
            return false
          stores += 1
          failed = stores === 3
          return failed
        }
        const result = yield* run(WEEK_2)
        assert.isTrue(failed)
        assert.deepStrictEqual(
          idx.requests.map(({ code }) => code),
          ["AADI", "BBCA", "CUAN", "CUAN"]
        )
        assert.deepInclude(result, {
          outcome: "partial",
          changed: 1,
          unchanged: 2,
        })
        assert.deepStrictEqual(result.kept, [
          { code: "AADI", lists: ["directors"] },
        ] as unknown)
        assert.deepStrictEqual(seen(db, "CUAN", "directors"), [
          ["2026-12-04", "2026-12-11"],
        ])
      })
    }
  )

  it.effect("fails with what it had done when its store is down", () => {
    const { db, run } = world(...codes(COMPANIES_PER_STEP + 1))
    let stores = 0
    db.failBatch = (sql) =>
      sql.some((each) => each.includes("profile_read (")) &&
      ++stores > COMPANIES_PER_STEP
    return Effect.gen(function* () {
      const failed = yield* Effect.flip(run())
      assert.instanceOf(failed, StepFailed)
      assert.deepInclude(runRecord(db, "cron-2026-12-04"), {
        outcome: "failed",
        companies: COMPANIES_PER_STEP + 1,
        changed: COMPANIES_PER_STEP,
      })
    })
  })

  // Every company failed or kept a list but those that break the streak:
  // the most a run's record names, which localSteps holds to a step result.
  it.effect(
    "reports every failure at the most companies a run accepts",
    () => {
      // In code order, the order a run reads them in.
      const listed = codes(MAX_PROFILES).sort()
      const { idx, run } = world(...listed)
      listed.forEach((code, index) => {
        if (index % MAX_CONSECUTIVE_FAILURES > 0) idx.unreachable.add(code)
      })
      return Effect.gen(function* () {
        const result = yield* run()
        assert.deepInclude(result, {
          outcome: "partial",
          companies: MAX_PROFILES,
          changed: MAX_PROFILES / MAX_CONSECUTIVE_FAILURES,
        })
        assert.lengthOf(
          result.failures,
          MAX_PROFILES - MAX_PROFILES / MAX_CONSECUTIVE_FAILURES
        )
      })
    },
    120_000
  )
})
