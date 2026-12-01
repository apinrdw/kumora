// What starts each KSEI run, quiet where its job is and outlined on its
// attention item.
import { IconFileAnalytics, IconHistory } from "@tabler/icons-react"

import { RowRunAction } from "@/components/admin/archive/row-action"
import {
  deepBackfillKseiFn,
  parseKseiNowFn,
  runKseiNowFn,
} from "@/server/admin/ksei.functions"
import type { RunId } from "@/server/archive/run"

interface JobActionProps {
  // Whether a run of the job is in progress: a KSEI archive run or a Deep
  // backfill, which are one job, or a KSEI parse run.
  readonly inProgress: boolean
  readonly outlined?: boolean
  // Told the run's id before the page's data reloads.
  readonly onStarted?: (id: RunId) => void
}

export function RunNowAction(props: JobActionProps) {
  return (
    <RowRunAction
      label="Run now"
      job="Archive run"
      start={runKseiNowFn}
      {...props}
    />
  )
}

export function ParseNowAction(props: JobActionProps) {
  return (
    <RowRunAction
      label="Parse now"
      job="Parse run"
      icon={IconFileAnalytics}
      start={parseKseiNowFn}
      {...props}
    />
  )
}

export function DeepBackfillAction(props: JobActionProps) {
  return (
    <RowRunAction
      label="Deep backfill"
      icon={IconHistory}
      start={deepBackfillKseiFn}
      confirm={{
        title: "Start a deep backfill?",
        description:
          "Probes ksei.co.id for each month since November 2018 that the archive lacks and KSEI no longer lists.",
        confirmLabel: "Deep backfill",
      }}
      {...props}
    />
  )
}
