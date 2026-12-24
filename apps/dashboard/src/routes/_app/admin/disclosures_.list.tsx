import { createFileRoute } from "@tanstack/react-router"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import { Effect } from "effect"

import {
  DisclosureFilters,
  DisclosurePager,
  DisclosureTable,
  NotCategorizedBanner,
} from "@/components/admin/disclosures/disclosure-list"
import {
  type DisclosureListFilter,
  parseDisclosureListSearch,
} from "@/lib/disclosure-list-search"
import type { ReadParsedRows } from "@/components/admin/disclosures/parsed-rows"
import {
  disclosureListFn,
  disclosureParsedRowsFn,
} from "@/server/admin/disclosure-list.functions"

export const Route = createFileRoute("/_app/admin/disclosures_/list")({
  staticData: {
    feature: "admin",
    crumbs: () =>
      Effect.succeed([
        { label: "Admin" },
        { label: "Disclosures", link: { to: "/admin/disclosures" } },
        { label: "Disclosure list" },
      ]),
  },
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseDisclosureListSearch(raw)),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) =>
    runLoader(loadServerFn(() => disclosureListFn({ data: deps }))),
  head: () => ({ meta: [{ title: "Disclosure list · KUMORA Terminal" }] }),
  component: DisclosureListPage,
})

const readParsedRows: ReadParsedRows = (key) =>
  loadServerFn(() => disclosureParsedRowsFn({ data: { key } }))

function DisclosureListPage() {
  const page = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { older: _older, newer: _newer, ...filter } = search
  const onFilter = (change: Partial<DisclosureListFilter>) =>
    void navigate({
      search: { ...filter, ...change, older: undefined, newer: undefined },
      resetScroll: false,
    })
  return (
    <div className="flex flex-col gap-4 py-6">
      <h1 className="text-[28px] leading-9 font-semibold tracking-[-0.01em]">
        Disclosure list
      </h1>
      <NotCategorizedBanner count={page.notCategorizedYet} filter={filter} />
      <DisclosureFilters
        search={search}
        retired={page.retired}
        onFilter={onFilter}
      />
      <DisclosureTable
        key={search.older ?? search.newer ?? ""}
        rows={page.rows}
        readParsedRows={readParsedRows}
      />
      <DisclosurePager filter={filter} page={page} />
    </div>
  )
}
