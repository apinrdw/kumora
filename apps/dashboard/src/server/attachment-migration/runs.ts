// The attachment migration runs on the shared run machinery
// (src/server/archive/): rows in ArchiveDb, starts and last run. They are a
// run kind of the disclosure archive, whose bucket never held run records,
// so the cutover import finds none and only marks the kind imported.
import { Context, type DateTime } from "effect"

import { recentRunsRead } from "../archive/history.ts"
import type { PageRead, Rows } from "../archive/page-read.ts"
import { type ArchiveSource, dailyRunIdAt, type RunId } from "../archive/run.ts"
import { writeRunRow } from "../archive/run-rows.ts"
import { lastRunsRead, runRead, startRunOf } from "../archive/runs.ts"
import { type ArchiveWorkflow, onWorkflow } from "../archive/workflow.ts"
import {
  AttachmentMigrationResult,
  AttachmentMigrationSummary,
  AttachmentMigrationTrigger,
  runningAttachmentMigrationResult,
} from "./run-result.ts"

// The attachment migration run's Workflow, ATTACHMENT_MIGRATION
// (alchemy.run.ts).
export class AttachmentMigrationWorkflow extends Context.Service<
  AttachmentMigrationWorkflow,
  Context.Service.Shape<typeof ArchiveWorkflow>
>()("dashboard/attachment-migration/AttachmentMigrationWorkflow") {}

const onMigrationWorkflow = onWorkflow(AttachmentMigrationWorkflow)

const ATTACHMENT_MIGRATION_RUNS = {
  runName: "Attachment migration run",
  archive: "disclosure",
  runKind: "migrate-attachments",
  runsPrefix: "migration-runs/attachments/",
  triggers: AttachmentMigrationTrigger.literals,
  runIdAt: dailyRunIdAt,
  result: AttachmentMigrationResult,
  summary: AttachmentMigrationSummary,
  summaryCounts: {},
  readersPastRetention: {},
  running: runningAttachmentMigrationResult,
} satisfies ArchiveSource<
  AttachmentMigrationTrigger,
  AttachmentMigrationSummary,
  AttachmentMigrationResult
>

export const writeAttachmentMigrationRun = (
  result: AttachmentMigrationResult
) => writeRunRow(ATTACHMENT_MIGRATION_RUNS, result)

// `read` with the run's own Workflow as its ArchiveWorkflow.
const onOwn = <Kinds, A, E>(
  read: Omit<PageRead<A, E, ArchiveWorkflow>, "kinds"> & {
    readonly kinds: Kinds
  }
) => ({
  ...read,
  read: (rows: ReadonlyArray<Rows>) => onMigrationWorkflow(read.read(rows)),
})

// The last run and the last finished one, for the admin page.
export const lastAttachmentMigrationRuns = onOwn(
  lastRunsRead(ATTACHMENT_MIGRATION_RUNS)
)

// The runs started in the 30 days to `now`, newest first, for the run log.
export const recentAttachmentMigrationRuns = (now: DateTime.Utc) =>
  onOwn(recentRunsRead(ATTACHMENT_MIGRATION_RUNS, now))

// The run with `id`, for the run log to open: undefined without one.
export const attachmentMigrationRunById = (id: RunId) =>
  onOwn(runRead(ATTACHMENT_MIGRATION_RUNS, id))

export const startAttachmentMigrationRun = (
  id: RunId,
  trigger: AttachmentMigrationTrigger
) => onMigrationWorkflow(startRunOf(ATTACHMENT_MIGRATION_RUNS, id, trigger))
