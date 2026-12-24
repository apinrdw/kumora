// IDX's Keterbukaan Informasi list, read from `www.idx.id`'s GetAnnouncement,
// which serves it without the Cloudflare challenge `www.idx.co.id` answers a
// Worker with (as ../shareholding/listing.ts reads its own list). It answers
// `{ResultCount, Replies: [{pengumuman, attachments}]}`, newest first, for a
// span of days in one language. Spec apinrdw/kumora#715, "Source".
import type { WibDate } from "@workspace/relay"
import { NonRetryable } from "@workspace/server"
import { Effect, Schema } from "effect"
import { HttpClient } from "effect/http"

import { collectCapped, parseJson } from "../archive/capped-body.ts"
import { sha256Hex } from "../archive/hash.ts"
import { runError } from "../archive/run.ts"
import {
  type DisclosureKey,
  type DisclosureLanguage,
  disclosureKeyOf,
} from "./key.ts"

const ANNOUNCEMENTS = "https://www.idx.id/primary/ListedCompany/GetAnnouncement"

// Replies a page asks for: IDX answers up to 500.
export const PAGE_SIZE = 500

// The most bytes a page's response may take; past it, the page is asked for
// again with half as many replies, and only a reply over it alone fails the
// listing. A reply with six attachments took ~3.5 KB on 2026-11-26, so a
// full page takes ~1.75 MB, and a step holds one page at a time. One reply
// may take any part of it: a reply goes to the bucket, never into a step
// result. IDX's English listing repeats one reply of up to 4.6 MB several
// times in a row (2024-10-03), so a full page there is 40 MB.
export const MAX_PAGE_BYTES = 8 * 1024 * 1024

// The most disclosures one day's listing in one language reads, against
// ~200 on a usual day and 1,773 on 2024-04-30, an annual-report deadline.
export const MAX_DAY_DISCLOSURES = 5000

// The most pages one day's listing in one language asks for, those over
// MAX_PAGE_BYTES included: 10 full pages read MAX_DAY_DISCLOSURES, and the
// worst day seen, 2024-10-03 in English, took 33 as pages shrink and grow.
// A stretch of replies too big for a full page takes ~18 (9 refused as the
// page halves to one reply, 9 as it grows back), so a day of under
// MAX_DAY_DISCLOSURES with five such stretches still lists.
export const MAX_DAY_REQUESTS = 100

// The longest attachment path kept: it is part of the attachment's key in
// the bucket and of each step result that names it.
export const MAX_PATH_LENGTH = 400

// The longest disclosure key kept, for the same reason. IDX's are ~40
// characters.
export const MAX_KEY_LENGTH = 200

// IDX may list an entry before it has filled in its Id2, as it seems to have
// on 2026-12-23: that entry alone is skipped. One without the field is
// another shape, and fails the page.
// Decision: a malformed disclosure entry is skipped, not failed
// (apps/dashboard/docs/adr/0140-a-malformed-disclosure-entry-is-skipped-not-failed.md)
const Reply = Schema.Struct({
  pengumuman: Schema.Struct({ Id2: Schema.NullOr(Schema.String) }),
  attachments: Schema.Array(Schema.Struct({ FullSavePath: Schema.String })),
})

const Page = Schema.Struct({
  ResultCount: Schema.Number,
  Replies: Schema.Array(Reply),
})

// The longest title kept; a register report's is ~50 characters, and the
// longest of 500 IDX listed for 10 November 2026 was 186.
const MAX_TITLE_LENGTH = 1000

// The longest stock code and form id kept.
const MAX_CODE_LENGTH = 100

const trimmed = (max: number) => Schema.Trim.check(Schema.isMaxLength(max))

// A reply's fields, read apart from Reply: one without them is listed and
// stored all the same.
// Decision: a disclosure version's fields are read from what is stored, and fail no run
// (apps/dashboard/docs/adr/0153-a-disclosure-versions-fields-are-read-from-what-is-stored.md)
const Fields = Schema.Struct({
  pengumuman: Schema.Struct({
    JudulPengumuman: trimmed(MAX_TITLE_LENGTH).check(Schema.isNonEmpty()),
    Kode_Emiten: Schema.NullOr(trimmed(MAX_CODE_LENGTH)),
    Form_Id: Schema.NullOr(trimmed(MAX_CODE_LENGTH)),
  }),
  attachments: Schema.Array(
    Schema.Struct({
      FullSavePath: Schema.String,
      // Whether it is other than the version's main attachment.
      IsAttachment: Schema.Boolean,
    })
  ),
})

// What an Indonesian version says of itself: the code of its stock and its
// form id, null where IDX names none, its title, and by its attachments'
// paths whether each is the main one. Or why that couldn't be read.
export type VersionFields =
  | {
      readonly read: true
      readonly stockCode: string | null
      readonly title: string
      readonly formId: string | null
      readonly attachments: ReadonlyMap<string, boolean>
    }
  // At most MAX_RUN_ERROR_LENGTH characters.
  | { readonly read: false; readonly error: string }

// A version as the index takes it: its attachments' paths, each once and
// sorted, an Indonesian version's fields, undefined for an English one, and
// its listing's digest.
export interface VersionContent {
  readonly paths: ReadonlyArray<string>
  readonly fields: VersionFields | undefined
  readonly digest: string
}

// A version as a listing step stores it: its key, the reply exactly as IDX
// sent it, and its content.
export interface ListedVersion extends VersionContent {
  readonly key: DisclosureKey
  readonly reply: string
}

// One listing page: its versions, and why each entry it skipped was
// skipped. A reply with no disclosure key is skipped whole; an attachment
// with no path is skipped, and its version kept.
// Decision: a malformed disclosure entry is skipped, not failed
// (apps/dashboard/docs/adr/0140-a-malformed-disclosure-entry-is-skipped-not-failed.md)
export interface ListedPage {
  readonly versions: ReadonlyArray<ListedVersion>
  readonly skipped: ReadonlyArray<string>
}

// The listing couldn't be read: the run fails with this message, which the
// admin page shows.
class ListingUnreadable extends Schema.TaggedError<ListingUnreadable>()(
  "ListingUnreadable",
  { message: Schema.String }
) {}

// A page's response was over MAX_PAGE_BYTES.
class PageOverCap extends Schema.TaggedError<PageOverCap>()(
  "PageOverCap",
  {}
) {}

const listingUrl = Effect.fnUntraced(function* (
  day: WibDate,
  language: DisclosureLanguage,
  indexFrom: number,
  pageSize: number
) {
  const date = day.replaceAll("-", "")
  const url = new URL(ANNOUNCEMENTS)
  for (const [name, value] of [
    ["kodeEmiten", ""],
    ["emitenType", "*"],
    ["indexFrom", String(indexFrom)],
    ["pageSize", String(pageSize)],
    ["dateFrom", date],
    ["dateTo", date],
    ["lang", language],
    ["keyword", ""],
  ])
    url.searchParams.set(name, value)
  return url.href
})

// The attachment's path on IDX's site, which www.idx.id serves as
// www.idx.co.id lists it; undefined when FullSavePath isn't a URL or its
// path is over MAX_PATH_LENGTH.
const pathOf = Effect.fnUntraced(function* (fullSavePath: string) {
  if (!URL.canParse(fullSavePath)) return undefined
  const path = new URL(fullSavePath).pathname
  return path.length > MAX_PATH_LENGTH ? undefined : path
})

// The paths of a reply's attachments, each once, and why each attachment
// without one was skipped.
const attachmentsOf = Effect.fnUntraced(function* (
  key: DisclosureKey,
  language: DisclosureLanguage,
  reply: typeof Reply.Type
) {
  const paths = new Set<string>()
  const skipped: Array<string> = []
  for (const { FullSavePath } of reply.attachments) {
    const path = yield* pathOf(FullSavePath)
    if (path === undefined)
      skipped.push(
        `IDX listed disclosure ${key} (${language}) with an attachment at ${FullSavePath.slice(0, 200)}, not a URL of at most ${MAX_PATH_LENGTH} characters`
      )
    else paths.add(path)
  }
  return { paths: [...paths].sort(), skipped }
})

// A reply's title as IDX lists it, trimmed; empty when it lists none.
const ListedTitle = Schema.Struct({
  pengumuman: Schema.Struct({ JudulPengumuman: Schema.String }),
})

// What tells a listing's revision from another's, the same way for both
// languages: its title and its attachments' paths, sorted, and nothing
// else, IDX's CreatedDate included. A SHA-256 of them as JSON, in hex.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
const digestOf = Effect.fnUntraced(function* (
  raw: unknown,
  paths: ReadonlyArray<string>
) {
  const title = yield* Schema.decodeUnknownEffect(ListedTitle)(raw).pipe(
    Effect.map(({ pengumuman }) => pengumuman.JudulPengumuman.trim()),
    Effect.orElseSucceed(() => "")
  )
  return yield* sha256Hex(
    new TextEncoder().encode(JSON.stringify([title, paths]))
  )
})

const unreadable = Effect.fnUntraced(function* (error: string) {
  const fields: VersionFields = { read: false, error: yield* runError(error) }
  return fields
})

// The fields of a reply as IDX sent it. An attachment whose path IDX lists
// twice is the main one if either entry is.
const fieldsOf = Effect.fnUntraced(
  function* (raw: unknown) {
    const { pengumuman, attachments } =
      yield* Schema.decodeUnknownEffect(Fields)(raw)
    const mains = new Map<string, boolean>()
    for (const { FullSavePath, IsAttachment } of attachments) {
      const path = yield* pathOf(FullSavePath)
      if (path !== undefined)
        mains.set(path, mains.get(path) === true || !IsAttachment)
    }
    const fields: VersionFields = {
      read: true,
      stockCode: pengumuman.Kode_Emiten || null,
      title: pengumuman.JudulPengumuman,
      formId: pengumuman.Form_Id || null,
      attachments: mains,
    }
    return fields
  },
  Effect.catchTag("SchemaError", ({ message }) => unreadable(message))
)

// The fields of an Indonesian version as the bucket holds it, `stored`;
// undefined when the bucket holds none.
export const storedFields = Effect.fnUntraced(
  function* (stored: string | undefined) {
    if (stored === undefined)
      return yield* unreadable("The bucket holds no such version")
    return yield* fieldsOf(
      yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(
        stored
      )
    )
  },
  Effect.catchTag("SchemaError", () =>
    unreadable("The stored version isn't JSON")
  )
)

// The content of a version as the bucket holds it: `stored`, the reply a
// listing step wrote, which decoded as a listing's reply then.
export const storedContent = Effect.fnUntraced(function* (
  key: DisclosureKey,
  language: DisclosureLanguage,
  stored: string
) {
  const raw = yield* Schema.decodeUnknownEffect(
    Schema.fromJsonString(Schema.Unknown)
  )(stored)
  const reply = yield* Schema.decodeUnknownEffect(Reply)(raw)
  const { paths } = yield* attachmentsOf(key, language, reply)
  const content: VersionContent = {
    paths,
    fields: language === "id" ? yield* storedFields(stored) : undefined,
    digest: yield* digestOf(raw, paths),
  }
  return content
})

// A reply as a version, and what of it is skipped.
const versionOf = Effect.fnUntraced(function* (
  day: WibDate,
  language: DisclosureLanguage,
  raw: unknown,
  reply: typeof Reply.Type
) {
  const { Id2 } = reply.pengumuman
  const key = Id2 === null ? undefined : yield* disclosureKeyOf(Id2, language)
  if (key === undefined || key.length > MAX_KEY_LENGTH)
    return {
      version: undefined,
      skipped: [
        `IDX listed a disclosure on ${day} (${language}) whose Id2 isn't a publish time and number: ${Id2 === null ? "null" : Id2.slice(0, 200)}`,
      ],
    }
  const { paths, skipped } = yield* attachmentsOf(key, language, reply)
  const version: ListedVersion = {
    key,
    reply: JSON.stringify(raw),
    paths,
    fields: language === "id" ? yield* fieldsOf(raw) : undefined,
    digest: yield* digestOf(raw, paths),
  }
  return { version, skipped }
})

// One page of at most `pageSize` replies of `day`'s listing in `language`,
// from `indexFrom`, how many replies it held, and how many the whole listing
// holds; PageOverCap when its response is over MAX_PAGE_BYTES.
const readPage = Effect.fnUntraced(function* (
  day: WibDate,
  language: DisclosureLanguage,
  indexFrom: number,
  pageSize: number
) {
  const url = yield* listingUrl(day, language, indexFrom, pageSize)
  const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient)
  const raw = yield* client.get(url).pipe(
    Effect.flatMap((response) =>
      collectCapped(response.stream, MAX_PAGE_BYTES, () => new PageOverCap())
    ),
    Effect.flatMap((bytes) =>
      parseJson(bytes, `IDX's disclosures of ${day} (${language})`)
    ),
    Effect.catchTag("HttpClientError", ({ reason }) =>
      Effect.fail(
        new ListingUnreadable({
          message:
            reason._tag === "StatusCodeError"
              ? `IDX's disclosures of ${day} (${language}) answered ${reason.response.status} (${url})`
              : `IDX's disclosures of ${day} (${language}) couldn't be read: ${reason.message}`,
        })
      )
    )
  )
  const page = yield* Schema.decodeUnknownEffect(Page)(raw).pipe(
    // IDX changed the listing: retrying won't fix it.
    Effect.catchTag("SchemaError", (error) =>
      Effect.fail(
        new NonRetryable({
          message: `IDX's disclosures no longer match their Schema: ${error.message}`,
        })
      )
    )
  )
  const rawReplies = (raw as { readonly Replies: ReadonlyArray<unknown> })
    .Replies
  const listed = yield* Effect.forEach(page.Replies, (reply, index) =>
    versionOf(day, language, rawReplies[index], reply)
  )
  const read: ListedPage = {
    versions: listed.flatMap(({ version }) =>
      version === undefined ? [] : [version]
    ),
    skipped: listed.flatMap(({ skipped }) => skipped),
  }
  return { total: page.ResultCount, replies: listed.length, read }
})

// Every version IDX lists for `day` in `language`, a page at a time: `each`
// takes each page before the next page is read, so a step holds one page at
// most. A page over MAX_PAGE_BYTES is asked for again with half as many
// replies, down to one; each page read whole lets the next ask for twice as
// many, up to PAGE_SIZE.
export const forEachListedPage = Effect.fnUntraced(function* <E, R>(
  day: WibDate,
  language: DisclosureLanguage,
  each: (page: ListedPage) => Effect.Effect<void, E, R>
) {
  let read = 0
  let pageSize = PAGE_SIZE
  for (let requests = 0; ; requests++) {
    if (read >= MAX_DAY_DISCLOSURES)
      return yield* new NonRetryable({
        message: `IDX lists more than ${MAX_DAY_DISCLOSURES} disclosures on ${day} (${language}), more than a disclosure run reads`,
      })
    if (requests === MAX_DAY_REQUESTS)
      return yield* new NonRetryable({
        message: `IDX's disclosures of ${day} (${language}) took more than ${MAX_DAY_REQUESTS} pages, more than a disclosure run reads`,
      })
    const listed = yield* readPage(day, language, read, pageSize).pipe(
      Effect.catchTag("PageOverCap", () => Effect.succeed(undefined))
    )
    if (listed === undefined) {
      if (pageSize === 1)
        return yield* new NonRetryable({
          message: `IDX's disclosure of ${day} (${language}) at index ${read} is over ${MAX_PAGE_BYTES} bytes`,
        })
      pageSize = Math.floor(pageSize / 2)
      continue
    }
    yield* each(listed.read)
    read += listed.replies
    if (listed.replies === 0 || read >= listed.total) return read
    pageSize = Math.min(PAGE_SIZE, pageSize * 2)
  }
})
