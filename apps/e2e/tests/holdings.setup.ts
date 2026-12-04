import { test as setup } from "../support/test"

import { ADMIN } from "../support/accounts"
import {
  parseNow,
  seedHoldingsFixtures,
  seedRegisterReportFixtures,
} from "../support/parsed-holdings"

// Serial: the above-5% days resolve against the investor-type reports, and one
// parse run per test, since three in one overran the 30 s test timeout under an
// evidence run's load.
setup.describe.serial("Parsed holdings", () => {
  setup.use({ storageState: ADMIN.storageState })

  setup("parses the investor-type reports", async ({ page }) => {
    await seedHoldingsFixtures()
    await parseNow(page, "investor-type")
  })

  setup("parses the archived above-5% days", async ({ page }) => {
    await parseNow(page, "above-5%")
  })

  setup("parses the archived above-1% months", async ({ page }) => {
    await parseNow(page, "above-1%")
  })

  setup("parses the archived register reports", async ({ page }) => {
    await seedRegisterReportFixtures()
    await parseNow(page, "register-report", "Partial")
  })
})
