import { createFileRoute } from "@tanstack/react-router"
import { Effect, Option, Schema } from "effect"
import { loadServerFn, runLoader } from "@workspace/server/loader"

import { StatusLine } from "@/components/admin/archive/status-line"
import {
  CorporateActionsTable,
  STATUS_FILTERS,
} from "@/components/admin/corporate-actions/corporate-actions-table"
import type { ArchiveState } from "@/server/archive/archive-status"
import { corporateActionsFn } from "@/server/admin/corporate-actions.functions"

const loadPage = loadServerFn(() => corporateActionsFn())

// `status` narrows the list; none shows every status.
const Search = Schema.Struct({
  status: Schema.optional(Schema.Literals(STATUS_FILTERS)),
})
const decodeSearch = Schema.decodeUnknownOption(Search)

export const Route = createFileRoute("/_app/admin/corporate-actions")({
  staticData: {
    feature: "admin",
    crumbs: () =>
      Effect.succeed([{ label: "Admin" }, { label: "Corporate actions" }]),
  },
  // No loaderDeps: the filter narrows the actions already read.
  validateSearch: (raw: Record<string, unknown>): typeof Search.Type =>
    Option.getOrElse(decodeSearch(raw), () => ({})),
  loader: () => runLoader(loadPage),
  head: () => ({ meta: [{ title: "Corporate actions · KUMORA Terminal" }] }),
  component: CorporateActionsPage,
})

// Why the page's state is what it is, given how many actions are held.
const WHY = {
  "nothing-archived": () => "No corporate action is stored yet.",
  "needs-attention": (held: number) =>
    `${held === 1 ? "1 held corporate action applies" : `${held} held corporate actions apply`} nothing until an admin applies a factor to it or dismisses it.`,
  waiting: () =>
    "Some corporate actions wait for their ex-date's Day close before they are checked.",
  current: () => "Every corporate action is applied or dismissed.",
} as const satisfies Record<ArchiveState, (held: number) => string>

function CorporateActionsPage() {
  const { state, held, actions } = Route.useLoaderData()
  const { status = "all" } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <div className="flex max-w-[120rem] flex-col gap-6 py-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] leading-9 font-semibold tracking-[-0.01em]">
          Corporate actions
        </h1>
        <StatusLine state={state}>{WHY[state](held)}</StatusLine>
      </header>
      <CorporateActionsTable
        actions={actions}
        filter={status}
        onFilter={(filter) =>
          void navigate({
            search: filter === "all" ? {} : { status: filter },
            replace: true,
            resetScroll: false,
          })
        }
      />
    </div>
  )
}
