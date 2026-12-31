// The Disclosure list (GLOSSARY.md): its filters, its table of disclosures,
// each row opening below itself to its current attachments and each earlier
// revision's, and its Older/Newer pages
// (../../../server/disclosures/disclosure-list.ts).
import { IconChevronRight, IconExternalLink } from "@tabler/icons-react"
import { Link, useHydrated } from "@tanstack/react-router"
import { WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type ReactNode, useId, useState } from "react"

import { nameOf } from "@/components/admin/disclosures/category-name"
import {
  ParseBadge,
  ParsedDetail,
  type ReadParsedRows,
} from "@/components/admin/disclosures/parsed-rows"
import { KBadge, type KBadgeTone } from "@/components/k/badge"
import { KInput } from "@/components/k/input"
import { KSelect, type KSelectOption } from "@/components/k/select"
import { kFocus } from "@/components/k/styles"
import {
  type DisclosureListFilter,
  type DisclosureListSearch,
  TITLE_MIN,
} from "@/lib/disclosure-list-search"
import { attachmentFileHref } from "@/lib/attachment-file-href"
import { datedTime, plain } from "@/lib/format"
import { field } from "@/lib/search-field"
import {
  type CountedCategory,
  DisclosureCategory,
  NOT_CATEGORIZED_YET,
  type StoredCategory,
} from "@/server/disclosures/disclosure-category"
import type {
  AttachmentState,
  DisclosureListPage,
  DisclosureListRow,
  EarlierRevision,
  ListedAttachment,
} from "@/server/disclosures/disclosure-list"
import {
  attachmentFileName,
  attachmentUrl,
  type DisclosureKey,
} from "@/server/disclosures/key"

const ALL = "all" as const

const NOT_STORED: Record<
  Exclude<AttachmentState, "stored">,
  { label: string; tone: KBadgeTone }
> = {
  waiting: { label: "Waiting", tone: "info" },
  stuck: { label: "Stuck", tone: "warning" },
  unavailable: { label: "Unavailable", tone: "down" },
  "not-found": { label: "Not found", tone: "neutral" },
}

/** One attachment of the disclosure `disclosureKey`: once stored, its
 * file from the archive, with IDX's copy beside it; else why it isn't. Its
 * file name shows, and its whole path is its title. */
function AttachmentEntry({
  disclosureKey,
  attachment: { path, state },
}: {
  disclosureKey: DisclosureKey
  attachment: ListedAttachment
}) {
  const file = Effect.runSync(attachmentFileName(path))
  if (state !== "stored")
    return (
      <span className="inline-flex max-w-full min-w-0 items-center gap-2">
        <span className="font-data truncate text-xs" title={path}>
          {file}
        </span>
        <KBadge tone={NOT_STORED[state].tone} icon={false}>
          {NOT_STORED[state].label}
        </KBadge>
      </span>
    )
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-2">
      <a
        href={Effect.runSync(attachmentFileHref(disclosureKey, path))}
        target="_blank"
        rel="noreferrer"
        title={path}
        className={cn(
          "font-data inline-flex min-w-0 items-center gap-1 rounded-xs text-xs leading-6 text-primary",
          kFocus
        )}
      >
        <span className="truncate">{file}</span>
        <IconExternalLink
          aria-hidden
          className="size-3.5 shrink-0"
          stroke={1.75}
        />
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
      <a
        href={Effect.runSync(attachmentUrl(path))}
        target="_blank"
        rel="noreferrer"
        className={cn(
          "text-secondary-text shrink-0 rounded-xs text-xs leading-6 hover:text-foreground",
          kFocus
        )}
      >
        <span className="sr-only">{file} on </span>IDX
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </span>
  )
}

function CategoryCell({ row }: { row: DisclosureListRow }) {
  if (row.englishOnly)
    return <span>{Effect.runSync(nameOf("uncategorized"))}</span>
  if (row.category === null)
    return (
      <KBadge tone="warning" icon={false}>
        {Effect.runSync(nameOf(NOT_CATEGORIZED_YET))}
      </KBadge>
    )
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span>{Effect.runSync(nameOf(row.category))}</span>
      {row.olderRules && (
        <KBadge
          tone="neutral"
          icon={false}
          title="Decided under older rules; a run decides it again"
        >
          older rules
        </KBadge>
      )}
    </span>
  )
}

function TitleCell({ row }: { row: DisclosureListRow }) {
  if (row.title !== null)
    return (
      <>
        <span className="text-pretty">{row.title}</span>
        {row.revisions.length > 0 && (
          <KBadge
            tone="neutral"
            icon={false}
            title="IDX listed it again with another title or other files; open it for the earlier revisions"
          >
            revised
          </KBadge>
        )}
      </>
    )
  return (
    <span className="text-secondary-text italic">
      {row.englishOnly
        ? "English version only"
        : row.fields === null
          ? "Title not read yet"
          : "Title unreadable"}
    </span>
  )
}

/** A list of `attachments` of the disclosure `disclosureKey`, each marked
 * when it is its version's main one. */
function AttachmentList({
  disclosureKey,
  attachments,
  label,
}: {
  disclosureKey: DisclosureKey
  attachments: ReadonlyArray<ListedAttachment>
  label: string
}) {
  return (
    <ul aria-label={label} className="flex flex-col gap-1">
      {attachments.map((attachment) => (
        <li key={attachment.path} className="flex min-w-0 items-center gap-2">
          <AttachmentEntry
            disclosureKey={disclosureKey}
            attachment={attachment}
          />
          {attachment.main && (
            <span className="text-secondary-text text-xs">main</span>
          )}
        </li>
      ))}
    </ul>
  )
}

const LANGUAGE_NAME: Record<EarlierRevision["language"], string> = {
  id: "Indonesian",
  en: "English",
}

/** The revisions of `disclosureKey` a later one superseded, newest first,
 * each with its title and the files it listed, as they stand now. */
function EarlierRevisions({
  disclosureKey,
  revisions,
}: {
  disclosureKey: DisclosureKey
  revisions: ReadonlyArray<EarlierRevision>
}) {
  const headingId = useId()
  if (revisions.length === 0) return null
  return (
    <section aria-labelledby={headingId} className="mt-3">
      <h3 id={headingId} className="text-secondary-text text-xs font-[550]">
        Earlier revisions
      </h3>
      <ol className="mt-1 flex flex-col gap-2">
        {revisions.map((revision) => {
          const name = `Revision ${revision.revision} (${LANGUAGE_NAME[revision.language]})`
          return (
            <li key={`${revision.language}${revision.revision}`}>
              <p className="text-xs">
                <span className="font-[550]">{name}</span>
                {revision.title !== null && (
                  <span className="text-pretty">: {revision.title}</span>
                )}
              </p>
              {revision.attachments.length === 0 ? (
                <p className="text-secondary-text text-xs">
                  It listed no attachment.
                </p>
              ) : (
                <AttachmentList
                  disclosureKey={disclosureKey}
                  attachments={revision.attachments}
                  label={`${name} attachments of ${disclosureKey}`}
                />
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function MainAttachment({ row }: { row: DisclosureListRow }) {
  const [main, ...others] = row.attachments
  if (main === undefined)
    return <span className="text-secondary-text">No attachment</span>
  return (
    <span className="flex min-w-0 items-center gap-2">
      <AttachmentEntry disclosureKey={row.key} attachment={main} />
      {others.length > 0 && (
        <span className="text-secondary-text shrink-0 text-xs whitespace-nowrap">
          +{others.length} more
        </span>
      )}
    </span>
  )
}

// Each cell's label, which a stacked row shows beside it.
const CELL =
  "block px-3 py-0.5 align-top min-[40rem]:table-cell min-[40rem]:py-1.5 min-[40rem]:border-b min-[40rem]:border-border before:text-secondary-text before:mr-2 before:text-xs before:content-[attr(data-label)] min-[40rem]:before:content-none"

/** A disclosure's row and, opened, the row below it listing every
 * attachment. `aside` sits beside its title, `detail` under its
 * attachments. */
function DisclosureRow({
  row,
  open,
  onToggle,
  aside,
  detail,
}: {
  row: DisclosureListRow
  open: boolean
  onToggle: () => void
  aside?: ReactNode
  detail?: ReactNode
}) {
  const id = useId()
  return (
    <tbody className="block border-b border-border py-2 min-[40rem]:table-row-group min-[40rem]:border-0 min-[40rem]:py-0">
      <tr className="block min-[40rem]:table-row">
        <td className={cn(CELL, "w-10 min-[40rem]:pr-0")}>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={onToggle}
            className={cn(
              "group text-secondary-text inline-flex min-h-6 items-center gap-1 rounded-xs text-xs hover:text-foreground",
              kFocus
            )}
          >
            <IconChevronRight
              aria-hidden
              stroke={1.75}
              className="size-4 transition-transform group-aria-expanded:rotate-90"
            />
            <span className="sr-only min-[40rem]:sr-only">
              Attachments of {row.key}
            </span>
            <span aria-hidden className="min-[40rem]:hidden">
              Attachments
            </span>
          </button>
        </td>
        <td
          data-label="Published"
          className={cn(CELL, "num whitespace-nowrap")}
        >
          {Effect.runSync(datedTime(row.publishedAt))}
        </td>
        <td data-label="Stock" className={cn(CELL, "num font-[650]")}>
          {row.stockCode ?? "—"}
        </td>
        <td data-label="Category" className={CELL}>
          <CategoryCell row={row} />
        </td>
        <td data-label="Title" className={cn(CELL, "min-[40rem]:w-full")}>
          <span className="inline-flex flex-wrap items-center gap-x-2">
            <TitleCell row={row} />
            {aside}
          </span>
        </td>
        <td
          data-label="Attachment"
          className={cn(CELL, "min-[40rem]:max-w-72")}
        >
          <MainAttachment row={row} />
        </td>
      </tr>
      <tr id={id} hidden={!open} className="block min-[40rem]:table-row">
        <td
          colSpan={6}
          className="bg-elevated block px-3 py-2 min-[40rem]:table-cell min-[40rem]:border-b min-[40rem]:border-border min-[40rem]:pl-13"
        >
          {row.attachments.length === 0 ? (
            <p className="text-secondary-text text-xs">
              Its versions list no attachment.
            </p>
          ) : (
            <AttachmentList
              disclosureKey={row.key}
              attachments={row.attachments}
              label={`Attachments of ${row.key}`}
            />
          )}
          <EarlierRevisions disclosureKey={row.key} revisions={row.revisions} />
          <p className="font-data text-secondary-text mt-1 text-xs break-all">
            {row.key}
          </p>
          {detail}
        </td>
      </tr>
    </tbody>
  )
}

const HEAD =
  "h-9 border-b border-border px-3 text-left text-xs font-[450] whitespace-nowrap text-muted-foreground"

/** The page's disclosures, several rows open at once; none open on a new
 * page. */
export function DisclosureTable({
  rows,
  readParsedRows,
}: {
  rows: ReadonlyArray<DisclosureListRow>
  readParsedRows: ReadParsedRows
}) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const toggle = (key: string) =>
    setOpened((last) => {
      const next = new Set(last)
      if (!next.delete(key)) next.add(key)
      return next
    })
  if (rows.length === 0)
    return (
      <p className="bg-surface text-secondary-text rounded-md border border-border p-6 text-center text-[13px]">
        No disclosure matches these filters.
      </p>
    )
  return (
    <div className="bg-surface overflow-hidden rounded-md border border-border">
      <table
        aria-label="Disclosures"
        className="block w-full border-separate border-spacing-0 text-[13px] leading-[18px] min-[40rem]:table"
      >
        <thead className="hidden min-[40rem]:table-header-group">
          <tr>
            <th scope="col" className={HEAD}>
              <span className="sr-only">Open</span>
            </th>
            <th scope="col" className={HEAD}>
              Published
            </th>
            <th scope="col" className={HEAD}>
              Stock
            </th>
            <th scope="col" className={HEAD}>
              Category
            </th>
            <th scope="col" className={HEAD}>
              Title
            </th>
            <th scope="col" className={HEAD}>
              Main attachment
            </th>
          </tr>
        </thead>
        {rows.map((row) => (
          <DisclosureRow
            key={row.key}
            row={row}
            open={opened.has(row.key)}
            onToggle={() => toggle(row.key)}
            aside={<ParseBadge parse={row.parse} />}
            detail={
              opened.has(row.key) && (
                <ParsedDetail
                  disclosure={row.key}
                  parse={row.parse}
                  read={readParsedRows}
                />
              )
            }
          />
        ))}
      </table>
    </div>
  )
}

const categoryOptions = Effect.fnUntraced(function* (
  retired: ReadonlyArray<StoredCategory>
) {
  const categories: ReadonlyArray<CountedCategory> = [
    ...DisclosureCategory.literals,
    ...retired,
    NOT_CATEGORIZED_YET,
  ]
  const options: Array<KSelectOption<CountedCategory | typeof ALL>> = [
    { value: ALL, label: "All categories" },
  ]
  for (const category of categories)
    options.push({ value: category, label: yield* nameOf(category) })
  return options
})

type OnFilter = (change: Partial<DisclosureListFilter>) => void

// A filter as typed, sent on Enter or when the field is left: `normal` of
// it, or undefined when that is empty. `refusal` says why a normal value
// can't be sent, which stays unsent.
function TypedFilter({
  label,
  value,
  normal,
  refusal,
  onSend,
  disabled,
  placeholder,
  className,
  inputClassName,
}: {
  label: string
  value: string
  normal: (typed: string) => string
  refusal?: (normal: string) => string | undefined
  onSend: (value: string | undefined) => void
  disabled: boolean
  placeholder?: string
  className?: string
  inputClassName?: string
}) {
  const [draft, setDraft] = useState({
    typed: value,
    seen: value,
    error: undefined as string | undefined,
  })
  if (draft.seen !== value)
    setDraft({ typed: value, seen: value, error: undefined })
  const send = () => {
    const sent = normal(draft.typed)
    const error = sent === "" ? undefined : refusal?.(sent)
    setDraft({ ...draft, error })
    if (error === undefined && sent !== value)
      onSend(sent === "" ? undefined : sent)
  }
  return (
    <form
      role="search"
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <KInput
        label={label}
        disabled={disabled}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        value={draft.typed}
        error={draft.error}
        onChange={(event) =>
          setDraft({ ...draft, typed: event.currentTarget.value })
        }
        onBlur={send}
        className={className}
        inputClassName={inputClassName}
      />
    </form>
  )
}

/** The filters, every one in the URL. Disabled until hydrated: before that,
 * Enter in a typed one reloads the page without it. */
export function DisclosureFilters({
  search,
  retired,
  onFilter,
}: {
  search: DisclosureListSearch
  retired: ReadonlyArray<StoredCategory>
  onFilter: OnFilter
}) {
  const disabled = !useHydrated()
  const day = (value: string) => Effect.runSync(field(WibDate, value))
  return (
    <div className="flex flex-wrap items-end gap-3">
      <KSelect
        label="Category"
        disabled={disabled}
        options={Effect.runSync(categoryOptions(retired))}
        value={search.category ?? ALL}
        onValueChange={(category) =>
          onFilter({ category: category === ALL ? undefined : category })
        }
        className="w-56"
      />
      <TypedFilter
        label="Stock code"
        disabled={disabled}
        placeholder="BBCA"
        value={search.stockCode ?? ""}
        normal={(typed) => typed.trim().toUpperCase()}
        onSend={(stockCode) => onFilter({ stockCode })}
        className="w-32"
        inputClassName="uppercase"
      />
      <TypedFilter
        label="Title"
        disabled={disabled}
        placeholder="Any part of a word"
        value={search.title ?? ""}
        normal={(typed) => typed.trim()}
        refusal={(title) =>
          title.length < TITLE_MIN
            ? `Type ${TITLE_MIN} characters or more`
            : undefined
        }
        onSend={(title) => onFilter({ title })}
        className="w-64"
      />
      <KInput
        label="From"
        type="date"
        disabled={disabled}
        value={search.from ?? ""}
        max={search.through}
        onChange={(event) => onFilter({ from: day(event.currentTarget.value) })}
        className="w-40"
      />
      <KInput
        label="Through"
        type="date"
        disabled={disabled}
        value={search.through ?? ""}
        min={search.from}
        onChange={(event) =>
          onFilter({ through: day(event.currentTarget.value) })
        }
        className="w-40"
      />
    </div>
  )
}

const PAGE_LINK = cn(
  "border-strong hover:bg-elevated inline-flex h-9 items-center rounded-sm border px-3 text-[13px]",
  kFocus
)

/** Newer and Older, each a link to its page, kept to the filters. */
export function DisclosurePager({
  filter,
  page: { newer, older, total },
}: {
  filter: DisclosureListFilter
  page: DisclosureListPage
}) {
  return (
    <nav
      aria-label="Pages"
      className="flex flex-wrap items-center justify-end gap-3 text-[13px]"
    >
      {total !== null && (
        <span className="num text-secondary-text mr-auto">
          {Effect.runSync(plain(total))}{" "}
          {total === 1 ? "disclosure" : "disclosures"}
        </span>
      )}
      {newer === null ? (
        <span aria-disabled className={cn(PAGE_LINK, "opacity-50")}>
          Newer
        </span>
      ) : (
        <Link
          to="/admin/disclosures/list"
          search={{ ...filter, newer }}
          className={PAGE_LINK}
        >
          Newer
        </Link>
      )}
      {older === null ? (
        <span aria-disabled className={cn(PAGE_LINK, "opacity-50")}>
          Older
        </span>
      ) : (
        <Link
          to="/admin/disclosures/list"
          search={{ ...filter, older }}
          className={PAGE_LINK}
        >
          Older
        </Link>
      )}
    </nav>
  )
}

/** How many disclosures runs have yet to categorize, while any are. */
export function NotCategorizedBanner({
  count,
  filter,
}: {
  count: number
  filter: DisclosureListFilter
}) {
  if (count === 0) return null
  return (
    <p
      role="status"
      className="bg-surface rounded-md border border-border px-4 py-3 text-[13px] leading-5 text-pretty"
    >
      <span className="num">{Effect.runSync(plain(count))}</span>{" "}
      {count === 1 ? "disclosure is" : "disclosures are"} not categorized yet;
      each disclosure run decides a batch.{" "}
      {filter.category !== NOT_CATEGORIZED_YET && (
        <Link
          to="/admin/disclosures/list"
          search={{ category: NOT_CATEGORIZED_YET }}
          className={cn("rounded-xs text-primary hover:underline", kFocus)}
        >
          Show them
        </Link>
      )}
    </p>
  )
}
