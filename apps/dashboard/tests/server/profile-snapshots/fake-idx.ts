// IDX for the profile snapshot run's tests: its list of codes, as the sector
// run's fake lists them, and each code's profile detail, contact fields and
// all. `answers` overrides a code's answer; `requests` holds each detail
// request's code and when it was sent, on the test's clock.
import { Clock, Effect, Layer } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"

import { PROFILES_URL } from "@/server/sectors/sync"

import { profile as listed } from "../sectors/fake-idx.ts"

// Every text a snapshot must not keep holds this word.
export const PRIVATE = "PRIVATE"

export const director = (Nama: string, Jabatan = "DIREKTUR") => ({
  Nama,
  Jabatan,
  Afiliasi: true,
  Email: `${PRIVATE} a director's email`,
})

// A profile in the shape of
// docs/research/idx-company-people-and-groups/company-profile-sample.json,
// with the parts that file's trimming dropped.
export const detail = (code: string) => ({
  Profiles: [
    {
      KodeEmiten: code,
      NamaEmiten: `PT ${code} Tbk`,
      PapanPencatatan: "Utama",
      TanggalPencatatan: "2024-12-05T00:00:00",
      Alamat: `${PRIVATE} street`,
      Telepon: `${PRIVATE} 021`,
      Email: `${PRIVATE} email`,
      NPWP: `${PRIVATE} tax number`,
    },
  ],
  Sekretaris: [{ Nama: `${PRIVATE} secretary`, Telepon: PRIVATE }],
  Direktur: [
    director("Dato' Dr. Low Tuck Kwong", "DIREKTUR UTAMA"),
    director("Jenny Quantero"),
  ],
  Komisaris: [
    { Nama: "Edwin Soeryadjaya", Jabatan: "KOMISARIS", Independen: false },
  ],
  KomiteAudit: [{ Nama: `${PRIVATE} committee`, Jabatan: "KETUA" }],
  PemegangSaham: [
    {
      Jumlah: 2766667800,
      Kategori: "Direksi",
      Nama: "DATO'            DR LOW TUCK KWONG",
      Pengendali: true,
      Persentase: 8.3,
    },
  ],
  AnakPerusahaan: [
    {
      BidangUsaha:
        "Aktivitas penunjang pertambangan dan penggalian lainnya\r\n",
      JumlahAset: 222532,
      Lokasi: "Jakarta",
      MataUang: "USD",
      Nama: "PT Kreasi Jasa Persada\r\n",
      Persentase: 100,
      Satuan: "RIBUAN",
      StatusOperasi: "Belum",
      TahunKomersil: "",
      Telepon: `${PRIVATE} subsidiary`,
    },
  ],
  KAP: [{ Nama: `${PRIVATE} auditor` }],
  Dividen: [{ Catatan: `${PRIVATE} dividend` }],
})

// Cloudflare's challenge, as www.idx.co.id answered it on 2026-12-01.
export const challenge = (status: number) =>
  new Response(
    "<!DOCTYPE html><html><head><title>Just a moment...</title></head></html>",
    { status, headers: { "content-type": "text/html" } }
  )

export interface FakeIdx {
  codes: ReadonlyArray<string>
  // What IDX's list of codes answers, when set.
  list: (() => Response) | undefined
  readonly details: Map<string, unknown>
  readonly answers: Map<string, () => Response>
  // Codes whose request never gets an answer, and those no connection
  // reaches IDX for.
  readonly stuck: Set<string>
  readonly unreachable: Set<string>
  readonly requests: Array<{ readonly code: string; readonly at: number }>
  readonly layer: Layer.Layer<HttpClient.HttpClient>
}

export const fakeIdx = (...codes: ReadonlyArray<string>): FakeIdx => {
  const answer = (code: string) =>
    idx.answers.get(code)?.() ??
    Response.json(idx.details.get(code) ?? detail(code))
  const idx: FakeIdx = {
    codes,
    list: undefined,
    details: new Map(),
    answers: new Map(),
    stuck: new Set(),
    unreachable: new Set(),
    requests: [],
    layer: Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request, url) =>
        Effect.gen(function* () {
          if (url.href === PROFILES_URL)
            return HttpClientResponse.fromWeb(
              request,
              idx.list?.() ??
                Response.json({ data: idx.codes.map((code) => listed(code)) })
            )
          const code = url.searchParams.get("KodeEmiten") ?? ""
          idx.requests.push({ code, at: yield* Clock.currentTimeMillis })
          if (idx.stuck.has(code)) return yield* Effect.never
          if (idx.unreachable.has(code))
            return yield* new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                request,
                description: "connection reset",
              }),
            })
          return HttpClientResponse.fromWeb(request, answer(code))
        })
      )
    ),
  }
  return idx
}
