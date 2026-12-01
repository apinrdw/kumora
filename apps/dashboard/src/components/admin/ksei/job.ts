// How the KSEI archive page names its jobs: a KSEI archive run and a Deep
// backfill, which are one job to start, and a KSEI parse run.
import type { KseiRunInProgress } from "@/server/ksei/archive-status"

export const JOB_NAME = {
  archive: "Archive run",
  deep: "Deep backfill",
  parse: "Parse run",
} as const satisfies Record<KseiRunInProgress, string>
