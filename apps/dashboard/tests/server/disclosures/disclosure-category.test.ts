import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { categoryOf } from "@/server/disclosures/disclosure-category"

// The 242 titles IDX listed on 20 or more versions, each with the category
// the owner approved for it (apinrdw/kumora#1100), as category,count,title.
const [csv = ""] = Object.values(
  import.meta.glob<string>(
    "../../../../../docs/research/idx-disclosure-categories/titles.csv",
    { query: "?raw", import: "default", eager: true }
  )
)

const approved = csv
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => {
    const [, category = "", title = ""] = /^([^,]+),\d+,(.*)$/.exec(line) ?? []
    return { category, title: title.replace(/^"(.*)"$/, "$1") }
  })

describe("a disclosure's category", () => {
  it.effect("is the approved one for each of IDX's large titles", () =>
    Effect.gen(function* () {
      assert.lengthOf(approved, 242)
      const wrong: Array<string> = []
      for (const { category, title } of approved) {
        const decided = yield* categoryOf(title)
        if (decided !== category)
          wrong.push(`${title}: ${decided}, not ${category}`)
      }
      assert.deepStrictEqual(wrong, [])
    })
  )

  it.effect("is a correction's of what it corrects", () =>
    Effect.gen(function* () {
      for (const title of [
        "Laporan Bulanan Registrasi Pemegang Efek (KOREKSI)",
        "Ralat Laporan Bulanan Registrasi Pemegang Efek",
        "Koreksi atas Laporan Bulanan Registrasi Pemegang Efek",
        "Laporan Bulanan Registrasi Pemegang Efek (Revisi)",
      ])
        assert.strictEqual(yield* categoryOf(title), "register-report", title)
    })
  )

  it.effect("ignores case and spacing", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* categoryOf(
          "  LAPORAN KEPEMILIKAN   ATAU SETIAP PERUBAHAN KEPEMILIKAN SAHAM PERUSAHAAN TERBUKA "
        ),
        "ownership-change"
      )
    })
  )

  it.effect("is Uncategorized when no rule fits, or the title is unread", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* categoryOf("Lain-lain"), "uncategorized")
      assert.strictEqual(
        yield* categoryOf("Laporan (KOREKSI)"),
        "uncategorized"
      )
      assert.strictEqual(yield* categoryOf(null), "uncategorized")
    })
  )
})
