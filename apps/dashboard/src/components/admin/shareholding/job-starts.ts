// What starts each job whose runs ArchiveDb records.
import { runProfileSnapshotNowFn } from "@/server/admin/profile-snapshots.functions"
import {
  parseAbove1NowFn,
  parseAbove5NowFn,
  parseClassificationNowFn,
  parseInvestorTypeNowFn,
  runArchiveNowFn,
} from "@/server/admin/shareholding.functions"
import type { RunId } from "@/server/archive/run"
import type { RunJob } from "@/server/shareholding/archive-status"

export const JOB_START = {
  archive: runArchiveNowFn,
  "profile-snapshot": runProfileSnapshotNowFn,
  "above-5": parseAbove5NowFn,
  "above-1": parseAbove1NowFn,
  "investor-type": parseInvestorTypeNowFn,
  "investor-classification": parseClassificationNowFn,
} as const satisfies Record<RunJob, () => Promise<{ readonly id: RunId }>>
