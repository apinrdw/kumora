// Which run a cron firing starts, for the Worker entry's `scheduled`
// (src/worker.ts). It lives outside worker.ts so a test can run it without
// TanStack Start or the Workers types, and returns the Promise of the
// archive's own cron.ts, for the reason ./shareholding/cron.ts gives.
import { runReconcileCron } from "./broker-totals/cron.ts"
import { RECONCILE_CRON } from "./broker-totals/schedule.ts"
import { runCorporateActionCheckCron } from "./corporate-actions/cron.ts"
import { CORPORATE_ACTION_CHECK_CRON } from "./corporate-actions/schedule.ts"
import { runDisclosureCron } from "./disclosures/cron.ts"
import { DISCLOSURE_CRON } from "./disclosures/schedule.ts"
import { runInferredBrokerCron } from "./inferred-brokers/cron.ts"
import { INFERRED_BROKER_CRON } from "./inferred-brokers/schedule.ts"
import { runKseiCron, runKseiParseCron } from "./ksei/cron.ts"
import { KSEI_CRON, KSEI_PARSE_CRON } from "./ksei/schedule.ts"
import { runSectorCron } from "./sectors/cron.ts"
import { SECTOR_CRON } from "./sectors/schedule.ts"
import { runLogoCron } from "./logos/cron.ts"
import { runOwnershipChangeCatchUpCron } from "./ownership-changes/cron.ts"
import { OWNERSHIP_CHANGE_CATCH_UP_CRON } from "./ownership-changes/schedule.ts"
import { LOGO_CRON } from "./logos/schedule.ts"
import { runProfileSnapshotCron } from "./profile-snapshots/cron.ts"
import { PROFILE_SNAPSHOT_CRON } from "./profile-snapshots/schedule.ts"
import { runArchiveCron, runParseCron } from "./shareholding/cron.ts"
import { PARSE_CRON } from "./shareholding/schedule.ts"
import { runSpecialBoardCron } from "./special-board/cron.ts"
import { SPECIAL_BOARD_CRON } from "./special-board/schedule.ts"

// The archive crons, the parse crons, the ownership-change catch-up, sector,
// logo, board, disclosure, profile snapshot and corporate-action check
// crons, on Production only, and the broker totals reconcile and the inferred
// broker run, on every stage (stage-crons.ts). Each firing names its expression, which picks its
// handler here; any other expression is the shareholding archive's.
const HANDLERS = new Map([
  [KSEI_CRON, runKseiCron],
  [KSEI_PARSE_CRON, runKseiParseCron],
  [PARSE_CRON, runParseCron],
  [OWNERSHIP_CHANGE_CATCH_UP_CRON, runOwnershipChangeCatchUpCron],
  [RECONCILE_CRON, runReconcileCron],
  [INFERRED_BROKER_CRON, runInferredBrokerCron],
  [SECTOR_CRON, runSectorCron],
  [LOGO_CRON, runLogoCron],
  [SPECIAL_BOARD_CRON, runSpecialBoardCron],
  [DISCLOSURE_CRON, runDisclosureCron],
  [PROFILE_SNAPSHOT_CRON, runProfileSnapshotCron],
  [CORPORATE_ACTION_CHECK_CRON, runCorporateActionCheckCron],
])

export const runCron = (cron: string, scheduledTime: number) =>
  (HANDLERS.get(cron) ?? runArchiveCron)(scheduledTime)
