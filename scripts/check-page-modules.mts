import { Effect } from "effect"

import { buildDashboardClient } from "../apps/dashboard/scripts/client-build.ts"
import { runScript } from "./lib/run.mts"
import { checkPageModules, pageRules } from "./page-modules.mts"

runScript(
  Effect.flatMap(buildDashboardClient, (build) =>
    checkPageModules(build, pageRules)
  )
)
