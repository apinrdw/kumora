// A fake xAI for the ownership-change parse run: a `fetch` behind the run's
// own xAI client (xaiWith), answering an upload with a file id, an answer
// from the reply recorded for the uploaded file's name, and a deletion. The
// replies are the probe's (docs/research/xai-ownership-changes/replies/),
// trimmed to their text and cost: fixtures/<name>.json. A name with no reply
// answers `{"reports":[]}`. Tests set a name's reply to a status (xAI
// refusing) or a text of their own, and read `requests`.
import { assert } from "@effect/vitest"
import { Effect, Layer, Redacted } from "effect"
import { FetchHttpClient } from "effect/http"

import { xaiWith } from "@/server/ownership-changes/xai"

const RECORDED = import.meta.glob<{
  readonly output_text: string
  readonly usage: { readonly cost_in_usd_ticks: number }
}>("./fixtures/*.json", { import: "default", eager: true })

// The probe's reply for the file `name` (fixtures/<name>.json).
export const recorded = (name: string) => {
  const reply = RECORDED[`./fixtures/${name}.json`]
  assert.isDefined(reply, name)
  return { text: reply.output_text, costTicks: reply.usage.cost_in_usd_ticks }
}

export type FakeReply =
  | { readonly text: string; readonly costTicks: number }
  | { readonly status: number }

export const TEST_KEY = "xai-test-key"

export interface FakeXai {
  // By uploaded file name.
  readonly replies: Map<string, FakeReply>
  // Every request: its method, path, and its JSON body when it has one.
  readonly requests: Array<{
    readonly method: string
    readonly path: string
    readonly authorization: string | null
    readonly body?: unknown
    readonly fileName?: string
  }>
  // Files uploaded and not deleted.
  readonly held: Set<string>
  readonly layer: ReturnType<typeof xaiWith>
}

export const fakeXai = (): FakeXai => {
  const names = new Map<string, string>()
  let uploads = 0
  const answer = Effect.fnUntraced(function* (request: Request) {
    const { pathname } = new URL(request.url)
    const authorization = request.headers.get("authorization")
    if (request.method === "POST" && pathname === "/v1/files") {
      const file = (yield* Effect.promise(() => request.formData())).get("file")
      const fileName = file instanceof File ? file.name : ""
      xai.requests.push({
        method: "POST",
        path: pathname,
        authorization,
        fileName,
      })
      const id = `file-${++uploads}`
      names.set(id, fileName)
      xai.held.add(id)
      return Response.json({ id })
    }
    if (request.method === "POST" && pathname === "/v1/responses") {
      const body = (yield* Effect.promise(() => request.json())) as {
        readonly input: ReadonlyArray<{
          readonly content: ReadonlyArray<{ readonly file_id?: string }>
        }>
      }
      xai.requests.push({ method: "POST", path: pathname, authorization, body })
      const fileId = body.input[0]?.content.find(
        ({ file_id }) => file_id !== undefined
      )?.file_id
      const reply = xai.replies.get(names.get(fileId ?? "") ?? "") ?? {
        text: '{"reports":[]}',
        costTicks: 1_000_000,
      }
      if ("status" in reply)
        return new Response("refused", { status: reply.status })
      return Response.json({
        id: "resp-1",
        model: "grok-4.3",
        status: "completed",
        output: [
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: reply.text }],
          },
        ],
        usage: { cost_in_usd_ticks: reply.costTicks },
      })
    }
    if (request.method === "DELETE" && pathname.startsWith("/v1/files/")) {
      xai.requests.push({ method: "DELETE", path: pathname, authorization })
      xai.held.delete(pathname.slice("/v1/files/".length))
      return Response.json({ deleted: true })
    }
    return new Response("not found", { status: 404 })
  })
  const fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    Effect.runPromise(
      answer(new Request(input, init))
    )) as typeof globalThis.fetch
  const xai: FakeXai = {
    replies: new Map(),
    requests: [],
    held: new Set(),
    layer: xaiWith(Redacted.make(TEST_KEY)).pipe(
      Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch))
    ),
  }
  return xai
}
