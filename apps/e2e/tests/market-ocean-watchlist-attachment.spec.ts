// A watchlist too large for one socket attachment still reaches the relay
// whole as its Ajaib on-demand set (spec apinrdw/kumora#908). Its own file so
// an evidence run of market-ocean-watchlist.spec.ts never records its
// watched books: 3,000 of them overran the test timeout while video records
// (apinrdw/kumora#1024).
import { MEMBER } from "../support/accounts"
import { openIngest, storeRecordedCodeList } from "../support/ingest"
import { expect, test } from "../support/test"
import {
  lastOnDemandCodes,
  openMarketOcean,
  WATCHLIST_KEY,
} from "../support/watchlist"

test.use({ storageState: MEMBER.storageState })

test.beforeEach(({ request }) => storeRecordedCodeList(request))

// 1,000 codes of 16 characters, the longest a code may be, serialize to about
// 18,000 bytes, past the 16,384 a socket attachment may hold.
test("a watchlist larger than a socket attachment reaches the relay whole as the on-demand set", async ({
  page,
}) => {
  const relay = await openIngest()
  const codes = Array.from(
    { length: 1_000 },
    (_, index) => `W${String(index).padStart(15, "0")}`
  )
  await page.addInitScript(
    ([key, seeded]) => window.localStorage.setItem(key, JSON.stringify(seeded)),
    [WATCHLIST_KEY, codes] as const
  )
  await openMarketOcean(page)
  await expect(
    page
      .getByRole("region", { name: "Watchlist" })
      .locator("article[data-code]")
  ).toHaveCount(codes.length)
  await expect
    .poll(() => lastOnDemandCodes(relay.received))
    .toEqual(expect.arrayContaining(codes))
  relay.close()
})
