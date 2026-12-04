// What a profile snapshot run leaves, for its attention item and the day log's
// opened run: the codes of the companies it couldn't read, by reason, and of
// those with a list kept, by list.
import { CodeRows } from "@/components/admin/archive/code-rows"
import type {
  ProfileList,
  ProfileSnapshotResult,
} from "@/server/profile-snapshots/run-result"

const LIST_LABEL = {
  listing: "Listing",
  directors: "Directors",
  commissioners: "Commissioners",
  shareholders: "Shareholders",
  subsidiaries: "Subsidiaries",
} as const satisfies Record<ProfileList, string>

export function CompaniesNotRead({
  failures,
}: Pick<ProfileSnapshotResult, "failures">) {
  return (
    failures.length > 0 && (
      <CodeRows
        label="Companies not read"
        entries={failures.map(({ code, message }) => [message, code])}
      />
    )
  )
}

export function ListsKept({ kept }: Pick<ProfileSnapshotResult, "kept">) {
  return (
    kept.length > 0 && (
      <CodeRows
        label="Lists kept"
        entries={kept.flatMap(({ code, lists }) =>
          lists.map((list) => [LIST_LABEL[list], code] as const)
        )}
      />
    )
  )
}
