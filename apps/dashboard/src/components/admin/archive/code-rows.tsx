// The stock codes a run left, under the reason or list they share: one row
// per label, so a bad run's thousands of codes make a few elements.
import { Effect } from "effect"

import { plain } from "@/lib/format"

import { NoteItem, NoteList } from "./notes"

// Codes a row shows before the rest, which a bad run can bring to thousands,
// fold away.
const CODES_SHOWN = 50

const codeList = (codes: ReadonlyArray<string>) =>
  Effect.succeed({
    shown: codes.slice(0, CODES_SHOWN).join(", "),
    rest: codes.slice(CODES_SHOWN),
  })

// The codes under each label, labels in the order first met.
const codesByLabel = (
  entries: ReadonlyArray<readonly [label: string, code: string]>
) =>
  Effect.sync(() => {
    const byLabel = new Map<string, Array<string>>()
    for (const [label, code] of entries) {
      const codes = byLabel.get(label)
      if (codes === undefined) byLabel.set(label, [code])
      else codes.push(code)
    }
    return [...byLabel]
  })

/** `entries`' codes, a row per label they share. */
export function CodeRows({
  label,
  entries,
}: {
  // What the rows are, for a screen reader.
  label: string
  entries: ReadonlyArray<readonly [label: string, code: string]>
}) {
  return (
    <NoteList label={label}>
      {Effect.runSync(codesByLabel(entries)).map(([reason, codes]) => {
        const { shown, rest } = Effect.runSync(codeList(codes))
        return (
          <NoteItem key={reason}>
            <b className="font-semibold">{reason}:</b>{" "}
            <span className="font-data text-xs">{shown}</span>
            {rest.length > 0 && (
              <details>
                <summary className="text-secondary-text w-fit cursor-pointer">
                  and {Effect.runSync(plain(rest.length))} more
                </summary>
                <span className="font-data text-xs">{rest.join(", ")}</span>
              </details>
            )}
          </NoteItem>
        )
      })}
    </NoteList>
  )
}
