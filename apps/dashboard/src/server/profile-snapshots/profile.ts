// One company's profile from IDX: one GET of its detail, and what a snapshot
// keeps of it. docs/research/idx-company-people-and-groups/ has the
// endpoint's behaviour.
import type { StockCode } from "@workspace/relay"
import { Effect, Schema } from "effect"
import { HttpClient, type HttpClientResponse } from "effect/http"

import { readCapped } from "../archive/capped-body.ts"
import type { ProfileList } from "./run-result.ts"

const profileUrl = (code: StockCode) =>
  Effect.sync(
    () =>
      `https://www.idx.id/primary/ListedCompany/GetCompanyProfilesDetail?KodeEmiten=${encodeURIComponent(code)}&language=id-id`
  )

// A request, its body included, that takes longer fails its company. IDX
// answers in under a second.
export const PROFILE_TIMEOUT = "30 seconds"

// The profiles read on 2026-12-01 took 7.5 to 57 KB (12 codes, DSSA's 129
// subsidiaries among them). A list is part of its profile, so this also
// keeps its rows under the 2 MB D1 allows a value.
const MAX_PROFILE_BYTES = 1_000_000

// A published value as it stands: every field a list keeps is one.
const Published = Schema.NullOr(
  Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])
)

const rowOf = <const Field extends string>(fields: ReadonlyArray<Field>) =>
  Schema.Record(Schema.Literals(fields), Schema.optionalKey(Published))

// The fields kept, by IDX's name for the list. Nothing else of a profile is
// decoded: not its secretary, contacts, address, tax number, audit
// committee, auditors or dividends, nor a field IDX adds to a list.
// Decision: a snapshot stores a profile's lists on change, without contact fields
// (apps/dashboard/docs/adr/0152-a-profile-snapshot-is-stored-on-change-without-contact-fields.md)
const FIELDS = {
  listing: ["KodeEmiten", "NamaEmiten", "PapanPencatatan", "TanggalPencatatan"],
  directors: ["Nama", "Jabatan", "Afiliasi"],
  commissioners: ["Nama", "Jabatan", "Independen"],
  shareholders: ["Nama", "Kategori", "Jumlah", "Persentase", "Pengendali"],
  subsidiaries: [
    "Nama",
    "Persentase",
    "BidangUsaha",
    "Lokasi",
    "JumlahAset",
    "MataUang",
    "Satuan",
    "StatusOperasi",
    "TahunKomersil",
  ],
} as const satisfies Record<ProfileList, ReadonlyArray<string>>

const listOf = <const Field extends string>(fields: ReadonlyArray<Field>) =>
  Schema.NullOr(Schema.Array(rowOf(fields)))

const Profile = Schema.Struct({
  Profiles: Schema.Array(rowOf(FIELDS.listing)),
  Direktur: listOf(FIELDS.directors),
  Komisaris: listOf(FIELDS.commissioners),
  PemegangSaham: listOf(FIELDS.shareholders),
  AnakPerusahaan: listOf(FIELDS.subsidiaries),
})

const decodeProfile = Schema.decodeUnknownEffect(Schema.fromJsonString(Profile))

// A list's rows, each with its kept fields in FIELDS' order.
export type ProfileRows = ReadonlyArray<
  Readonly<Record<string, typeof Published.Type>>
>

type ProfileRead =
  | {
      readonly _tag: "Profile"
      readonly lists: ReadonlyArray<readonly [ProfileList, ProfileRows]>
    }
  // Only this company's profile couldn't be read.
  | { readonly _tag: "Failed"; readonly message: string }
  // IDX, or Cloudflare before it, refuses the reader: the run stops.
  | { readonly _tag: "Refused"; readonly message: string }

const failed = (message: string) =>
  Effect.succeed<ProfileRead>({ _tag: "Failed", message })

const refused = (message: string) =>
  Effect.succeed<ProfileRead>({ _tag: "Refused", message })

// 403 and Too Many Requests refuse whatever their body.
// Decision: the owner accepted IDX terms-of-use exposure for its crons
// (apps/dashboard/docs/adr/0009-the-owner-accepted-idx-s-terms-of-use-exposure.md)
const REFUSING = new Set([403, 429])

// What Cloudflare's challenge page holds, whatever status it comes with.
// Decision: the owner accepted IDX terms-of-use exposure for its crons
// (apps/dashboard/docs/adr/0009-the-owner-accepted-idx-s-terms-of-use-exposure.md)
const CHALLENGE = /just a moment|challenge-platform|cf-chl/i

const kept = Effect.fnUntraced(function* (code: StockCode, text: string) {
  const profile = yield* decodeProfile(text)
  // An answer for no company, or another's, is no profile of this one.
  const own = profile.Profiles.filter(
    ({ KodeEmiten }) =>
      typeof KodeEmiten === "string" && KodeEmiten.trim() === code
  ).slice(0, 1)
  if (own.length === 0) return yield* failed("IDX's answer isn't its profile")
  const read: ProfileRead = {
    _tag: "Profile",
    lists: [
      ["listing", own],
      ["directors", profile.Direktur ?? []],
      ["commissioners", profile.Komisaris ?? []],
      ["shareholders", profile.PemegangSaham ?? []],
      ["subsidiaries", profile.AnakPerusahaan ?? []],
    ],
  }
  return read
})

const readAnswer = Effect.fnUntraced(function* (
  code: StockCode,
  response: HttpClientResponse.HttpClientResponse
) {
  const { status } = response
  if (REFUSING.has(status)) return yield* refused(`IDX answered ${status}`)
  if (response.headers["cf-mitigated"] !== undefined)
    return yield* refused("Cloudflare answered with a challenge")
  const text = new TextDecoder().decode(
    yield* readCapped(response, MAX_PROFILE_BYTES, "IDX's profile")
  )
  // A page where JSON belongs is a challenge too, whatever it says.
  const isPage = text.trimStart().startsWith("<")
  if (isPage && (status === 200 || CHALLENGE.test(text)))
    return yield* refused("Cloudflare answered with a challenge")
  if (status !== 200) return yield* failed(`IDX answered ${status}`)
  return yield* kept(code, text)
})

// Its messages are fixed texts: a Schema's own would quote the profile.
export const readProfile = Effect.fn("readProfile")(function* (
  code: StockCode
) {
  const client = yield* HttpClient.HttpClient
  return yield* client.get(yield* profileUrl(code)).pipe(
    Effect.flatMap((response) => readAnswer(code, response)),
    Effect.catchTags({
      HttpClientError: () => failed("IDX couldn't be reached"),
      NonRetryable: ({ message }) => failed(message),
      SchemaError: () => failed("IDX's profile no longer matches its Schema"),
    }),
    Effect.timeoutOrElse({
      duration: PROFILE_TIMEOUT,
      orElse: () => failed(`IDX didn't answer in ${PROFILE_TIMEOUT}`),
    })
  )
})
