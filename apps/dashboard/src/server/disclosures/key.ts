// What names a disclosure, and where the disclosure archive keeps it in its
// bucket (DISCLOSURE_ARCHIVE_BUCKET in alchemy.run.ts):
//
//   disclosures/<key>/<language>.json        a disclosure version's first
//                                            revision, as listed
//   disclosures/<key>/<language>.r<n>.json   its revision n, from 2 on
//   disclosures/<key>/files/<path>           an attachment, once per path: an
//                                            empty pointer to its blob
//                                            (attachment-file.ts), or a whole
//                                            copy stored before pointers
//   blobs/<sha256>                           each distinct file, once
//   runs/                                    never written: ArchiveDb holds
//                                            the runs from the first
//   staging/<id>                             a file over 8 MiB, until it is
//                                            copied to its blob
//                                            (../archive/bucket.ts)
//
// `<key>` is the disclosure key, URI-encoded (it holds slashes), and
// `<path>` the attachment's path on IDX's site without its leading slash.
// Nothing under disclosures/ or blobs/ is ever deleted, and only the
// attachment migration run overwrites anything: a whole copy, with its
// pointer once the blob is written.
// Decision: a disclosure attachment points to its file, stored once by SHA-256
// (apps/dashboard/docs/adr/0187-a-disclosure-attachment-points-to-its-file-stored-once-by-sha-256.md)
import { WibDate } from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

// The language of a disclosure version, as IDX's `lang` parameter takes it.
export const DisclosureLanguage = Schema.Literals(["id", "en"])
export type DisclosureLanguage = typeof DisclosureLanguage.Type

// IDX's `Id2` ends in the version's language.
const ID2_SUFFIX: Record<DisclosureLanguage, string> = {
  id: "_id-id",
  en: "_en-us",
}

// The WIB date, YYYY-MM-DD, of a key's first eight digits.
// Decision: a disclosure is keyed by IDX's Id2 without its language
// (apps/dashboard/docs/adr/0136-a-disclosure-is-keyed-by-id2-without-its-language.md)
export const publishDateOf = (key: string) =>
  `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`

// IDX's `Id2` without its language suffix: when the disclosure was
// published (YYYYMMDDHHmmss, in WIB, at a time of a day the calendar has), a
// dash, and its number, such as `20261124230949-02894/FMS/OPS-BTIM/XI/26`.
// Every one of Production's 511,410 versions had such a time on 2026-12-24.
export const DisclosureKey = Schema.String.check(
  Schema.isPattern(/^\d{8}([01]\d|2[0-3])[0-5]\d[0-5]\d-.+$/),
  Schema.makeFilter((key) => Schema.is(WibDate)(publishDateOf(key)))
).pipe(Schema.brand("DisclosureKey"))
export type DisclosureKey = typeof DisclosureKey.Type

// When a disclosure was published, by its key's first 14 digits, in WIB, as
// an ISO instant: a time DisclosureKey's check has made sure of.
export const publishedAt = Effect.fnUntraced(function* (key: DisclosureKey) {
  const [, year, month, day, hour, minute, second] =
    /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)/.exec(key) ?? []
  return DateTime.formatIso(
    DateTime.makeUnsafe(
      `${year}-${month}-${day}T${hour}:${minute}:${second}+07:00`
    )
  )
})

// The disclosure key of a version IDX lists in `language`; undefined when
// its `Id2` doesn't end in that language's suffix or has no publish time
// on a day the calendar has.
// Decision: a disclosure is keyed by IDX's Id2 without its language
// (apps/dashboard/docs/adr/0136-a-disclosure-is-keyed-by-id2-without-its-language.md)
export const disclosureKeyOf = Effect.fnUntraced(function* (
  id2: string,
  language: DisclosureLanguage
) {
  const suffix = ID2_SUFFIX[language]
  if (!id2.endsWith(suffix)) return undefined
  const key = id2.slice(0, -suffix.length)
  return Schema.is(DisclosureKey)(key) ? key : undefined
})

const DISCLOSURES_PREFIX = "disclosures/"

const disclosurePrefix = Effect.fnUntraced(function* (key: DisclosureKey) {
  return `${DISCLOSURES_PREFIX}${encodeURIComponent(key)}/`
})

export const versionKey = Effect.fnUntraced(function* (
  key: DisclosureKey,
  language: DisclosureLanguage
) {
  return `${yield* disclosurePrefix(key)}${language}.json`
})

// A disclosure version's revision (GLOSSARY.md): 1 for the first stored,
// and each IDX lists after it the next.
export const Revision = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("Revision")
)
export type Revision = typeof Revision.Type

// Where a version's revision `revision` is: the first keeps the version's
// own key, so what was stored before revisions stays where it is.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
export const revisionKey = Effect.fnUntraced(function* (
  key: DisclosureKey,
  language: DisclosureLanguage,
  revision: Revision
) {
  return revision === 1
    ? yield* versionKey(key, language)
    : `${yield* disclosurePrefix(key)}${language}.r${revision}.json`
})

// `path` is the attachment's path on IDX's site, as `/StaticData/…/x.pdf`.
export const attachmentKey = Effect.fnUntraced(function* (
  key: DisclosureKey,
  path: string
) {
  return `${yield* disclosurePrefix(key)}files/${path.replace(/^\/+/, "")}`
})

// Where IDX serves the attachment at `path`: its path on www.idx.id, which a
// run downloads and the admin page links to. The path is IDX's data, and one
// without its leading slash would otherwise run on into the host name.
export const attachmentUrl = Effect.fnUntraced(function* (path: string) {
  return `https://www.idx.id${path.startsWith("/") ? "" : "/"}${path}`
})

// The file name of the attachment at `path`, its last part, which the
// Disclosure list shows and the stored file route names its download by;
// the whole path when it ends in a slash.
export const attachmentFileName = Effect.fnUntraced(function* (path: string) {
  return path.slice(path.lastIndexOf("/") + 1) || path
})
