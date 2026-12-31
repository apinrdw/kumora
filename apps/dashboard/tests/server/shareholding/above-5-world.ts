// The above-5% parse run's test world: fake IDX listing the above-5%
// fixtures, a real archive run, and real parse runs, read through the stock
// page.
import { StockCode } from "@workspace/relay"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

import { RunId } from "@/server/archive/run"
import {
  attachmentKey,
  DisclosureKey,
  publishDateOf,
} from "@/server/disclosures/key"
import { stockPage } from "@/server/holdings/stock-page"
import type { above1ParseRuns } from "@/server/shareholding/above-1-parse"
import { disclosureBucketOf } from "@/server/shareholding/above-5-disclosures"
import { above5ParseRuns } from "@/server/shareholding/above-5-parse"
import { archiveRun } from "@/server/shareholding/archive-run"
import { investorTypeParseRuns } from "@/server/shareholding/investor-type-parse"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import {
  type Above1Fixture,
  above1Fixture,
  above1Item,
  type Above5Fixture,
  above1Items,
  above5Fixture,
  above5Item,
  above5Items,
  type BrokenAbove1Fixture,
  type BrokenAbove5Fixture,
  disclaimerItems,
  type FakeIdx,
  fakeIdx,
  type GapAbove5Fixture,
  idxIdUrl,
  investorTypeFixture,
  investorTypeItem,
  listedSharesItems,
  type RepublishedAbove5Fixture,
  type SplitAbove1Fixture,
} from "./fake-idx.ts"
import { localSteps } from "../archive/local-steps.ts"
import { archiveDbOf, parseTriggerOf } from "../archive/runs.ts"
import { type MemoryBucket, memoryBucket } from "../archive/memory-bucket.ts"
import {
  type MemoryHoldingsDb,
  memoryHoldingsDb,
} from "../holdings/memory-holdings-db.ts"

export interface World {
  readonly idx: FakeIdx
  readonly bucket: MemoryBucket
  // The disclosure archive's, indexed in `bucket`'s ArchiveDb.
  readonly disclosures: MemoryBucket
  readonly holdings: MemoryHoldingsDb
}

// IDX listing the above-5% fixtures' reports, with the investor-type reports
// their listed shares come from unless `withoutListedShares`, and the
// above-1% fixtures' when `withAbove1`.
export const world = ({
  withoutListedShares = false,
  withAbove1 = false,
} = {}): World => ({
  idx: fakeIdx([
    ...above5Items(),
    ...(withoutListedShares ? [] : listedSharesItems()),
    ...(withAbove1 ? above1Items() : []),
  ]),
  bucket: memoryBucket(),
  disclosures: memoryBucket(),
  holdings: memoryHoldingsDb(),
})

// IDX listing the reports around 30 Nov's disclaimer, with the investor-type
// reports, whose October's lists MYOH unless `withoutMyohListed`.
export const disclaimerWorld = ({ withoutMyohListed = false } = {}): World => {
  const idx = fakeIdx([...disclaimerItems(), ...listedSharesItems()])
  if (!withoutMyohListed)
    idx.files.set(idxIdUrl(investorTypeItem("2026-10-30").Prospectus), {
      body: investorTypeFixture("with-myoh"),
      etag: '"etag-with-myoh"',
      lastModified: "Fri, 13 Nov 2026 10:28:42 GMT",
    })
  return {
    idx,
    bucket: memoryBucket(),
    disclosures: memoryBucket(),
    holdings: memoryHoldingsDb(),
  }
}

// Each run an hour after the last, so a version archived later is fetched
// later.
export const archive = ({ idx, bucket }: World, id: string) =>
  TestClock.adjust("1 hour").pipe(
    Effect.andThen(
      archiveRun(
        localSteps(
          Layer.mergeAll(idx.layer, bucket.layer, archiveDbOf(bucket).layer)
        ),
        {
          id: RunId.make(id),
          trigger: "cron",
          startedAt: new Date("2026-11-25T13:00:00Z"),
        }
      )
    )
  )

export const runParse =
  (
    runs:
      | typeof above5ParseRuns
      | typeof above1ParseRuns
      | typeof investorTypeParseRuns
  ) =>
  (
    {
      bucket,
      disclosures,
      holdings,
    }: Pick<World, "bucket" | "disclosures" | "holdings">,
    id: string
  ) =>
    TestClock.adjust("1 hour").pipe(
      Effect.andThen(
        runs.run(
          localSteps(
            Layer.mergeAll(
              bucket.layer,
              holdings.layer,
              archiveDbOf(bucket).layer,
              disclosureBucketOf(disclosures.layer)
            )
          ),
          {
            id: RunId.make(id),
            trigger: parseTriggerOf(id),
            startedAt: new Date("2026-11-25T14:00:00Z"),
          }
        )
      )
    )

export const parse = runParse(above5ParseRuns)
const parseInvestorType = runParse(investorTypeParseRuns)

// Archives every listed report, parses the investor-type ones for their
// listed shares, then runs the above-5% parse run.
export const archiveAndParse = Effect.fnUntraced(function* (
  w: World,
  id: string
) {
  yield* archive(w, `${id}T13`)
  yield* parseInvestorType(w, id)
  return yield* parse(w, id)
})

// IDX replaces a day's report in place with a fixture's bytes.
export const republish = (
  { idx }: World,
  dataDate: Above5Fixture,
  fixture: BrokenAbove5Fixture | GapAbove5Fixture | RepublishedAbove5Fixture
) => {
  idx.files.set(idxIdUrl(above5Item(dataDate).Prospectus), {
    body: above5Fixture(fixture),
    etag: `"etag-${dataDate}:${fixture}"`,
    lastModified: "Wed, 25 Nov 2026 09:00:00 GMT",
  })
}

// IDX replaces a month's above-1% report in place with a fixture's bytes.
export const republishAbove1 = (
  { idx }: Pick<World, "idx">,
  dataDate: Above1Fixture,
  fixture: Above1Fixture | BrokenAbove1Fixture | SplitAbove1Fixture
) => {
  idx.files.set(idxIdUrl(above1Item(dataDate).Prospectus), {
    body: above1Fixture(fixture),
    etag: `"etag-${dataDate}:${fixture}"`,
    lastModified: "Sat, 14 Nov 2026 09:00:00 GMT",
  })
}

// The holders-above-5% list as IDX titled its disclosures.
const LIST_TITLE = "Pemegang Saham di atas 5% (KSEI)"

// A disclosure of the list, published as `key` says, its KSEI letter the main
// attachment and `bytes` the other's; with none, a stored attachment whose
// file is gone.
export const publishList = Effect.fnUntraced(function* (
  { bucket, disclosures }: Pick<World, "bucket" | "disclosures">,
  key: string,
  bytes: Uint8Array | undefined,
  title = LIST_TITLE
) {
  const { database } = archiveDbOf(bucket)
  const disclosure = DisclosureKey.make(key)
  const [letter, list] = [`/${key}/surat.pdf`, `/${key}/lampiran.pdf`]
  database
    .prepare(
      "INSERT INTO disclosure_version (disclosure_key, language, day, " +
        "object_key, stored_at, title, fields, category, category_rules, paths) " +
        "VALUES (?, 'id', ?, 'x', 'y', ?, 'read', 'shareholder-structure', 1, ?)"
    )
    .run(key, publishDateOf(key), title, JSON.stringify([letter, list]))
  const attachment = database.prepare(
    "INSERT INTO disclosure_attachment (disclosure_key, path, day, " +
      "object_key, stored_at, bytes, is_main) VALUES (?, ?, ?, 'x', 'y', 1, ?)"
  )
  attachment.run(key, letter, publishDateOf(key), 1)
  attachment.run(key, list, publishDateOf(key), 0)
  if (bytes !== undefined)
    disclosures.objects.set(yield* attachmentKey(disclosure, list), {
      body: "",
      bytes,
      contentType: "application/pdf",
      customMetadata: {},
    })
})

// A stock's page as the stock page reads it.
export const pageOf = ({ holdings }: World, code: string) =>
  stockPage(StockCode.make(code), undefined).pipe(
    Effect.provide(Layer.merge(holdings.layer, memoryArchiveDb().layer))
  )

// A stock's above-5% blocks of `dataDate` as the stock page reads them, in
// report order.
export const heldOn = (w: World, dataDate: string, code: string) =>
  Effect.map(
    pageOf(w, code),
    ({ dailyHolders }) =>
      dailyHolders.find((day) => day.dataDate === dataDate)?.holders ?? []
  )
