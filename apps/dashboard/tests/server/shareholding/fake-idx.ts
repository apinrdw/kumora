// A fake IDX for the archive run: an HttpClient that answers the listing
// from the recorded fixture and each file from `www.idx.id`: a classification
// or investor-type report with a fixture's real bytes, any other with small
// bytes.
// Tests change `files` (an ETag, a status, delete for a 404), `listing`, or
// `listingResponse` (a 403, a changed shape) between runs.
import { assert } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"

import { LISTING_URL } from "@/server/shareholding/listing"

import above5Listing from "./fixtures/idx-listing-2026-11-25-above-5.json"
import disclaimerListing from "./fixtures/idx-listing-2026-12-01-above-5.json"
import recorded from "./fixtures/idx-listing-2026-11-14.json"

export type ListingItem = (typeof recorded.items)[number]

interface FakeFile {
  readonly body: string | Uint8Array<ArrayBuffer>
  // Left out of the response when null.
  readonly etag: string | null
  // Answered to a HEAD instead of `etag`, when set.
  readonly headEtag?: string
  readonly lastModified: string
  // Answered instead of the file, when set.
  readonly status?: number
}

export interface FakeIdx {
  listing: ReadonlyArray<ListingItem>
  // Answered instead of `listing`, when set.
  listingResponse: (() => Response) | undefined
  // Keyed by the `www.idx.id` URL a run downloads.
  readonly files: Map<string, FakeFile>
  // Every URL requested, in order.
  readonly requests: Array<string>
  // The URLs requested with HEAD, in order.
  readonly heads: Array<string>
  readonly layer: Layer.Layer<HttpClient.HttpClient>
}

const etagHeader = (etag: string | null): Record<string, string> =>
  etag === null ? {} : { etag }

export const idxIdUrl = (prospectus: string) =>
  prospectus.replace("https://www.idx.co.id/", "https://www.idx.id/")

// Real classification reports, trimmed to their title and header rows and the
// stocks AADI, ACRO, BBCA and WBSA (WBSA lists after March 2026), by data
// date: two of the Mar–Aug layout (May's rows carry an empty trailing cell)
// and two of the Sep 2026+ Local_/Foreign_ layout.
const CLASSIFICATION_FIXTURES = {
  "2026-03-31": "peng-03-00001-klasifikasi.xlsx",
  "2026-05-29": "peng-05-00003-klasifikasi.xlsx",
  "2026-09-30": "peng-2026-09-00026-klasifikasi.xlsx",
  "2026-10-30": "peng-2026-10-00028-klasifikasi.xlsx",
} as const
export type ClassificationFixture = keyof typeof CLASSIFICATION_FIXTURES

// Copies of the real reports, each broken one way
// (~/.t3/notes/kumora/363/break-classification-xlsx.py): October's with its
// `Total Scripless` renamed, March's naming a classification `BANKS`, May's
// with BBCA's bank holding one share past its total, September's with no
// stock rows, October's with its Foreign_Bank column named Local_Bank, and
// October's with BBCA's SHARE_CODE an error, a number, or no cell.
export type BrokenFixture =
  | "unknown-header"
  | "unknown-classification"
  | "unsummed"
  | "empty"
  | "repeated-column"
  | "error-code"
  | "numeric-code"
  | "no-code"
  | "duplicate-code"

// October's report with BBCA's SHARE_CODE an inline string of two
// rich-text runs, which reads as the original.
export type InlineFixture = "inline-code"

// Each fixture as a base64 data URL, by path (vitest.config.ts).
const FIXTURE_FILES = import.meta.glob<string>("./fixtures/*.xlsx", {
  query: "?inline",
  import: "default",
  eager: true,
})

// A fixture's bytes, fresh for each call.
export const classificationFixture = (
  name: ClassificationFixture | BrokenFixture | InlineFixture
) => {
  const dataUrl = FIXTURE_FILES[`./fixtures/classification-${name}.xlsx`]
  assert.isDefined(dataUrl)
  return new Uint8Array(Buffer.from(dataUrl.split(",")[1] ?? "", "base64"))
}

// The listing item of a fixture's report.
export const classificationItem = (dataDate: ClassificationFixture) => {
  const item = recorded.items.find((listed) =>
    listed.Prospectus.endsWith(`/${CLASSIFICATION_FIXTURES[dataDate]}`)
  )
  assert.isDefined(item)
  return item
}

// A fake IDX that lists only the fixtures' classification reports.
export const classificationIdx = () =>
  fakeIdx(
    (Object.keys(CLASSIFICATION_FIXTURES) as Array<ClassificationFixture>).map(
      classificationItem
    )
  )

// Real investor-type reports, trimmed to their title and header rows and the
// stocks AADI, BBCA, TRUE and WBSA (WBSA lists from April 2026), by data
// date (~/.t3/notes/kumora/402/trim-investor-type-xlsx.py): Nov 2025's
// unsplit layout with blank cells, Apr 2026's split layout with blank cells,
// TRUE's code a boolean cell and empty styled cells past its header's total
// column, and Oct 2026's split layout writing no holding as 0. Oct 2026's
// also holds the above-5% fixtures' stocks (ASRI, BIKE, CPGT, ENRG, MAMIP,
// NSSS), for their listed shares.
// Nov 2025's holds only AADI, which stocks-holdings.spec.ts seeds
// with the same rows, and TRUE, which it never opens, so shareholding-admin.spec.ts's
// Parse now can parse it into the Test stage's HoldingsDb beside that spec.
const INVESTOR_TYPE_FIXTURES = {
  "2025-11-28": "peng-11-00004-tipe.xlsx",
  "2026-04-30": "peng-04-00009-tipe.xlsx",
  "2026-10-30": "peng-2026-10-00027-tipe.xlsx",
} as const
export type InvestorTypeFixture = keyof typeof INVESTOR_TYPE_FIXTURES

// Copies of the real reports, each broken one way
// (~/.t3/notes/kumora/402/break-investor-type-xlsx.py): October's with its
// `TOTAL SCRIPLESS` renamed, April's with BBCA's domestic CP one share past
// its total, November's with TRUE coded AADI, and October's with no stock
// rows; and October's with a type cell an error
// (~/.t3/notes/kumora/479/break-above-1-xlsx.py).
export type BrokenInvestorTypeFixture =
  | "unknown-header"
  | "unsummed"
  | "duplicate-code"
  | "empty"
  | "error-shares"

// October's with MYOH too, for its listed shares.
type MyohInvestorTypeFixture = "with-myoh"

export const investorTypeFixture = (
  name:
    | InvestorTypeFixture
    | BrokenInvestorTypeFixture
    | MyohInvestorTypeFixture
) => {
  const dataUrl = FIXTURE_FILES[`./fixtures/investor-type-${name}.xlsx`]
  assert.isDefined(dataUrl)
  return new Uint8Array(Buffer.from(dataUrl.split(",")[1] ?? "", "base64"))
}

export const investorTypeItem = (dataDate: InvestorTypeFixture) => {
  const item = recorded.items.find((listed) =>
    listed.Prospectus.endsWith(`/${INVESTOR_TYPE_FIXTURES[dataDate]}`)
  )
  assert.isDefined(item)
  return item
}

// The listing items of every investor-type fixture's report.
export const investorTypeItems = () =>
  (Object.keys(INVESTOR_TYPE_FIXTURES) as Array<InvestorTypeFixture>).map(
    investorTypeItem
  )

// Real above-1% reports, trimmed to their disclaimer and header rows and the
// stocks AADI, BSDE, FLMC, RALS, TLKM and TRUE, by data date
// (~/.t3/notes/kumora/479/trim-above-1-xlsx.py): Feb 2026's INVESTOR_TYPE
// layout with `A` as foreign, padded origins and TRUE's code a boolean cell;
// Apr 2026's #DIV/0!-only rows, FLMC's missing HOLDINGS_SCRIP cell and
// RALS's PT RAMAYANA MAKMURSENTOSA twice; Aug and Sep 2026's sentence-case
// labels, AADI's `IR. T. PERMADI RACHMAT` becoming `T PERMADI RACHMAT`; and
// Oct 2026's CONTROLLER_OR_AFFILIATE column.
const ABOVE_1_FIXTURES = {
  "2026-02-27": "peng-02-00011-satu-persen.xlsx",
  "2026-04-30": "peng-04-00013-satu-persen.xlsx",
  "2026-08-31": "peng-2026-08-00023-satu-persen.xlsx",
  "2026-09-30": "peng-2026-09-00024-satu-persen.xlsx",
  "2026-10-30": "peng-2026-10-00029-satu-persen.xlsx",
} as const
export type Above1Fixture = keyof typeof ABOVE_1_FIXTURES

// Copies of October's, each broken one way
// (~/.t3/notes/kumora/479/break-above-1-xlsx.py): its PERCENTAGE renamed,
// row 6's HOLDINGS_SCRIPLESS as text or an error, Corporate as Corporates,
// and no holder rows.
export type BrokenAbove1Fixture =
  | "unknown-header"
  | "text-shares"
  | "error-shares"
  | "unknown-classification"
  | "empty"

// October's after a 5-for-1 split of AADI
// (~/.t3/notes/kumora/479/split-above-1-xlsx.py): 5x the shares, Adaro at
// Sep's 41.10%, Garibaldi Thohir down to 5.71% and Edwin Soeryadjaya up to
// 3.60%.
export type SplitAbove1Fixture = "split"

export const above1Fixture = (
  name: Above1Fixture | BrokenAbove1Fixture | SplitAbove1Fixture
) => {
  const dataUrl = FIXTURE_FILES[`./fixtures/above-1-${name}.xlsx`]
  assert.isDefined(dataUrl)
  return new Uint8Array(Buffer.from(dataUrl.split(",")[1] ?? "", "base64"))
}

export const above1Item = (dataDate: Above1Fixture) => {
  const item = recorded.items.find((listed) =>
    listed.Prospectus.endsWith(`/${ABOVE_1_FIXTURES[dataDate]}`)
  )
  assert.isDefined(item)
  return item
}

// The listing items of every above-1% fixture's report.
export const above1Items = () =>
  (Object.keys(ABOVE_1_FIXTURES) as Array<Above1Fixture>).map(above1Item)

// Real daily above-5% reports, trimmed to their title, header and legend
// rows and the stocks ASRI, BIKE, CPGT, ENRG, MAMIP, NSSS and TRUE, their
// blocks renumbered (~/.t3/notes/kumora/673/trim-above-5-xlsx.py), by data
// date: 11 and 12 Jun 2026 (ENRG's listed shares change, NSSS's PT SAMUEL
// TUMBUH BERSAMA leaves), 24 and 25 Jun (it returns), 19 Nov (ASRI's
// repeat blocks) and 20 Nov (repeats gone, renames). Every day holds BIKE's
// SENDI, whose accounts are a text, a fractional and an ambiguous integer
// count, MAMIP's single-account blocks with ambiguous counts, CPGT's two
// investors named ASIA ARGENTUM ASSETS HONG KONG LIMITED, and TRUE's code
// as a boolean cell. Their listing items were recorded on 25 Nov 2026.
const ABOVE_5_FIXTURES = {
  "2026-06-11": "peng-2026-06-11-00009-lima-persen.xlsx",
  "2026-06-12": "peng-2026-06-12-00010-lima-persen.xlsx",
  "2026-06-24": "peng-2026-06-24-00017-lima-persen.xlsx",
  "2026-06-25": "peng-2026-06-25-00018-lima-persen.xlsx",
  "2026-11-19": "peng-2026-11-19-00121-lima-persen.xlsx",
  "2026-11-20": "peng-2026-11-20-00122-lima-persen.xlsx",
} as const

// The real reports on both sides of 30 Nov 2026, when IDX added a disclaimer
// above the header, trimmed as above to BIKE, MAMIP and MYOH, and apart from
// ABOVE_5_FIXTURES, so most tests' days stay six. On 30 Nov MYOH's ST
// INTERNATIONAL CORPORATION has more combined shares than its one account.
// Their listing items were recorded on 1 Dec 2026.
const DISCLAIMER_FIXTURES = {
  "2026-11-27": "peng-2026-11-27-00127-lima-persen.xlsx",
  "2026-11-30": "peng-2026-11-30-00128-lima-persen.xlsx",
} as const
export type Above5Fixture =
  | keyof typeof ABOVE_5_FIXTURES
  | keyof typeof DISCLAIMER_FIXTURES

const ALL_ABOVE_5_FIXTURES = { ...ABOVE_5_FIXTURES, ...DISCLAIMER_FIXTURES }

// Copies of 20 Nov's, each broken one way
// (~/.t3/notes/kumora/673/break-above-5-xlsx.py): its Perubahan label
// renamed, its title a day on, BIKE's SENDI one share past its accounts'
// sum, its first account's Perubahan wrong, its % below 5, and the legend's
// last row dropped.
export type BrokenAbove5Fixture =
  | "unknown-header"
  | "mismatched-date"
  | "unresolvable-count"
  | "wrong-change"
  | "below-5"
  | "missing-legend"

// Copies of 30 Nov's with MYOH's ST INTERNATIONAL CORPORATION changed
// (~/.t3/notes/kumora/above-5-disclaimer/break-myoh-xlsx.py): a % its
// combined shares aren't, combined shares one below its account's, and the
// previous day's combined shares and % as the report date's.
export type GapAbove5Fixture =
  | "gap-off-percentage"
  | "gap-below-accounts"
  | "gap-both-days"

// Versions IDX republishes in place: 20 Nov's trimmed to BIKE alone,
// 19 or 20 Nov's without CPGT's ASIA ARGENTUM ASSETS HONG KONG LIMITED block
// held at Trimegah, its other block of that name kept, and 20 Nov's without
// either (~/.t3/notes/kumora/733/drop-above-5-block-xlsx.py).
export type RepublishedAbove5Fixture =
  | "republished"
  | "argentum-gone-2026-11-19"
  | "argentum-gone-2026-11-20"
  | "argentum-left-2026-11-20"

export const above5Fixture = (
  name:
    | Above5Fixture
    | BrokenAbove5Fixture
    | GapAbove5Fixture
    | RepublishedAbove5Fixture
) => {
  const dataUrl = FIXTURE_FILES[`./fixtures/above-5-${name}.xlsx`]
  assert.isDefined(dataUrl)
  return new Uint8Array(Buffer.from(dataUrl.split(",")[1] ?? "", "base64"))
}

export const above5Item = (dataDate: Above5Fixture) => {
  const file = ALL_ABOVE_5_FIXTURES[dataDate]
  const item = [...above5Listing.items, ...disclaimerListing.items].find(
    (listed) => listed.Prospectus.endsWith(`/${file}`)
  )
  assert.isDefined(item)
  return item
}

// The listing items of every above-5% fixture's report.
export const above5Items = () =>
  (Object.keys(ABOVE_5_FIXTURES) as Array<Above5Fixture>).map(above5Item)

// The listing items of the reports around 30 Nov's disclaimer.
export const disclaimerItems = () =>
  (Object.keys(DISCLAIMER_FIXTURES) as Array<Above5Fixture>).map(above5Item)

// May 2026's investor-type report, trimmed to the above-5% fixtures' stocks
// (~/.t3/notes/kumora/402/trim-investor-type-xlsx.py): the listed shares in
// force on the June days. Apart from INVESTOR_TYPE_FIXTURES, so the
// investor-type tests' months stay three.
const LISTED_SHARES_FIXTURE = "peng-05-00010-tipe.xlsx"

// The listing items of the investor-type reports whose listed shares the
// above-5% fixtures' days resolve against: May's and Oct 2026's.
export const listedSharesItems = () => {
  const may = recorded.items.find((listed) =>
    listed.Prospectus.endsWith(`/${LISTED_SHARES_FIXTURE}`)
  )
  assert.isDefined(may)
  return [may, investorTypeItem("2026-10-30")]
}

// What IDX serves at a listed URL: an investor-type, above-1% or above-5%
// report with a fixture its fixture's bytes, a classification report its
// fixture's bytes, or the Mar–Aug layout's May fixture for a month with none.
const fileBody = (prospectus: string) => {
  const [above1] =
    Object.entries(ABOVE_1_FIXTURES).find(([, file]) =>
      prospectus.endsWith(`/${file}`)
    ) ?? []
  if (above1 !== undefined) return above1Fixture(above1 as Above1Fixture)
  const [above5] =
    Object.entries(ALL_ABOVE_5_FIXTURES).find(([, file]) =>
      prospectus.endsWith(`/${file}`)
    ) ?? []
  if (above5 !== undefined) return above5Fixture(above5 as Above5Fixture)
  if (prospectus.endsWith(`/${LISTED_SHARES_FIXTURE}`)) {
    const dataUrl = FIXTURE_FILES["./fixtures/investor-type-2026-05-29.xlsx"]
    assert.isDefined(dataUrl)
    return new Uint8Array(Buffer.from(dataUrl.split(",")[1] ?? "", "base64"))
  }
  const [investorType] =
    Object.entries(INVESTOR_TYPE_FIXTURES).find(([, file]) =>
      prospectus.endsWith(`/${file}`)
    ) ?? []
  if (investorType !== undefined)
    return investorTypeFixture(investorType as InvestorTypeFixture)
  if (!prospectus.endsWith("-klasifikasi.xlsx"))
    return `xlsx bytes of ${prospectus}`
  const [dataDate = "2026-05-29"] =
    Object.entries(CLASSIFICATION_FIXTURES).find(([, file]) =>
      prospectus.endsWith(`/${file}`)
    ) ?? []
  return classificationFixture(dataDate as ClassificationFixture)
}

export const fakeIdx = (
  listing: ReadonlyArray<ListingItem> = recorded.items
): FakeIdx => {
  const files = new Map<string, FakeFile>(
    listing.map((item, index) => [
      idxIdUrl(item.Prospectus),
      {
        body: fileBody(item.Prospectus),
        etag: `"etag-${index}:0"`,
        lastModified: "Fri, 13 Nov 2026 10:28:42 GMT",
      },
    ])
  )
  const idx: FakeIdx = {
    listing,
    listingResponse: undefined,
    files,
    requests: [],
    heads: [],
    layer: Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request, url) =>
        Effect.sync(() => {
          idx.requests.push(url.href)
          if (request.method === "HEAD") idx.heads.push(url.href)
          if (url.href === LISTING_URL)
            return HttpClientResponse.fromWeb(
              request,
              idx.listingResponse?.() ??
                Response.json({
                  items: idx.listing,
                  meta: {
                    startIndex: 0,
                    pageSize: 9999,
                    pageTotal: 1,
                    search: "",
                  },
                })
            )
          const file = files.get(url.href)
          return HttpClientResponse.fromWeb(
            request,
            file === undefined
              ? new Response("Not Found", { status: 404 })
              : file.status !== undefined
                ? new Response("IDX error", { status: file.status })
                : new Response(file.body, {
                    headers: {
                      "content-type":
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                      ...etagHeader(
                        request.method === "HEAD"
                          ? (file.headEtag ?? file.etag)
                          : file.etag
                      ),
                      "last-modified": file.lastModified,
                    },
                  })
          )
        })
      )
    ),
  }
  return idx
}
