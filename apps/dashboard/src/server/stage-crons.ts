// The crons a stage's Worker runs, for alchemy.run.ts. Free of server
// imports, as the schedules it reads are; runCron (./crons.ts) tells them
// apart by expression.
import type { StageKind } from "@workspace/deploy"
import { Effect } from "effect"

import { RECONCILE_CRON } from "./broker-totals/schedule.ts"
import { CORPORATE_ACTION_CHECK_CRON } from "./corporate-actions/schedule.ts"
import { DISCLOSURE_CRON } from "./disclosures/schedule.ts"
import { INFERRED_BROKER_CRON } from "./inferred-brokers/schedule.ts"
import { KSEI_CRON, KSEI_PARSE_CRON } from "./ksei/schedule.ts"
import { LOGO_CRON } from "./logos/schedule.ts"
import { OWNERSHIP_CHANGE_CATCH_UP_CRON } from "./ownership-changes/schedule.ts"
import { PROFILE_SNAPSHOT_CRON } from "./profile-snapshots/schedule.ts"
import { SECTOR_CRON } from "./sectors/schedule.ts"
import { ARCHIVE_CRON, PARSE_CRON } from "./shareholding/schedule.ts"
import { SPECIAL_BOARD_CRON } from "./special-board/schedule.ts"

// Whether a stage runs the crons that read outside sources. Its stack sets
// the crons by it, and its Worker judges them by it (./stage.ts).
// Decision: crons that call outside sources run on Production only
// (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
export const runsSourceCrons = (kind: StageKind) =>
  Effect.succeed(kind === "production")

export const stageCrons = (runsSources: boolean) => [
  // Decision: crons that call outside sources run on Production only
  // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
  RECONCILE_CRON,
  // Decision: crons that call outside sources run on Production only
  // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
  INFERRED_BROKER_CRON,
  // Decision: crons that call outside sources run on Production only
  // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
  ...(runsSources
    ? [
        ARCHIVE_CRON,
        // Decision: crons that call outside sources run on Production only
        // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
        KSEI_CRON,
        // Decision: crons that call outside sources run on Production only
        // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
        KSEI_PARSE_CRON,
        // Decision: crons that call outside sources run on Production only
        // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
        PARSE_CRON,
        // Decision: crons that call outside sources run on Production only
        // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
        OWNERSHIP_CHANGE_CATCH_UP_CRON,
        // Decision: crons that call outside sources run on Production only
        // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
        SECTOR_CRON,
        // Decision: crons that call outside sources run on Production only
        // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
        LOGO_CRON,
        // Decision: crons that call outside sources run on Production only
        // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
        SPECIAL_BOARD_CRON,
        // Decision: crons that call outside sources run on Production only
        // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
        DISCLOSURE_CRON,
        // Decision: crons that call outside sources run on Production only
        // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
        PROFILE_SNAPSHOT_CRON,
        // Decision: crons that call outside sources run on Production only
        // (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
        CORPORATE_ACTION_CHECK_CRON,
      ]
    : []),
]
