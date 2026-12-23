// xAI's Grok, as the ownership-change parse run asks it: a file uploaded,
// then one answer of xAI's Responses API in the strict JSON schema the probe
// approved (docs/research/xai-ownership-changes/probe.py.txt), never stored at
// xAI, and the file deleted again. Only Production binds XAI_API_KEY
// (alchemy.run.ts); without it every read is unavailable and nothing is sent.
// Tests answer at the HTTP boundary from the probe's recorded replies.
//
// Decision: ownership changes are read by Grok and checked by rules
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import { WorkerEnv } from "@workspace/server"
import { Context, Effect, Layer, Redacted, Schema } from "effect"
import {
  FetchHttpClient,
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
} from "effect/http"

const API = "https://api.x.ai/v1"

// The model the owner approved: it read all 32 of the probe's filings right.
const XAI_MODEL = "grok-4.3"

// Raised whenever PROMPT or SCHEMA changes what an answer holds.
const PROMPT_VERSION = 1

// The parser version: the model and the prompt's version. A new one reads
// every ownership change again.
export const OWNERSHIP_PARSER_VERSION = `${XAI_MODEL}/${PROMPT_VERSION}`

const PROMPT =
  "This is an Indonesian report of ownership or change of ownership of a " +
  "listed company's shares (POJK 4/2024). Extract every holder it reports " +
  "and each transaction. Numbers use Indonesian format: '.' groups " +
  "thousands and ',' is the decimal mark; answer plain numbers (shares as " +
  "a count, percentages as e.g. 3.44 for 3,44%). Pembelian = buy, " +
  "Penjualan = sell, anything else = other. Langsung = direct, Tidak " +
  "Langsung = indirect. Use null for anything the filing does not state; " +
  "never guess. The filing may repeat the same report in English: report " +
  "each holder once."

const NUM = { type: ["number", "null"] }
const STR = { type: ["string", "null"] }

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["reports"],
  properties: {
    reports: {
      type: "array",
      description: "One per holder reported in the filing.",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "holder",
          "stock_code",
          "is_director_or_commissioner",
          "shares_before",
          "shares_after",
          "voting_pct_before",
          "voting_pct_after",
          "transactions",
        ],
        properties: {
          holder: { type: "string" },
          stock_code: STR,
          is_director_or_commissioner: { type: ["boolean", "null"] },
          shares_before: NUM,
          shares_after: NUM,
          voting_pct_before: NUM,
          voting_pct_after: NUM,
          transactions: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: [
                "kind",
                "ownership",
                "shares",
                "price_rp",
                "date",
                "purpose",
              ],
              properties: {
                kind: { type: "string", enum: ["buy", "sell", "other"] },
                ownership: {
                  type: ["string", "null"],
                  enum: ["direct", "indirect", null],
                },
                shares: NUM,
                price_rp: NUM,
                date: { type: ["string", "null"], description: "YYYY-MM-DD" },
                purpose: STR,
              },
            },
          },
        },
      },
    },
  },
}

// A request xAI hasn't answered by then fails: the probe's slowest answer
// to grok-4.3 from a PDF took 30 seconds.
const UPLOAD_TIMEOUT = "1 minute"
const ANSWER_TIMEOUT = "2 minutes"

// xAI down, slow or refusing: the disclosure waits for the next run.
class XaiUnavailable extends Schema.TaggedError<XaiUnavailable>()(
  "XaiUnavailable",
  { message: Schema.String }
) {}

// What Grok answered for one file: its text, null when the reply held none,
// and what it cost.
interface XaiAnswer {
  readonly text: string | null
  // usage.cost_in_usd_ticks: 1e-10 USD each.
  readonly costTicks: number
}

export class Xai extends Context.Service<
  Xai,
  {
    readonly read: (file: {
      readonly name: string
      readonly bytes: Uint8Array<ArrayBuffer>
    }) => Effect.Effect<XaiAnswer, XaiUnavailable>
  }
>()("dashboard/ownership-changes/Xai") {}

const Uploaded = Schema.Struct({ id: Schema.String })

// The Responses API's reply, of which only the message text and the cost are
// read.
const Reply = Schema.Struct({
  output: Schema.optional(
    Schema.Array(
      Schema.Struct({
        type: Schema.String,
        content: Schema.optional(
          Schema.NullOr(
            Schema.Array(
              Schema.Struct({
                type: Schema.String,
                text: Schema.optional(Schema.String),
              })
            )
          )
        ),
      })
    )
  ),
  usage: Schema.optional(
    Schema.Struct({ cost_in_usd_ticks: Schema.optional(Schema.Number) })
  ),
})

const MAX_DETAIL = 200

// Why a request failed, without anything it sent.
const unavailable =
  (what: string) => (error: HttpClientError.HttpClientError) =>
    Effect.gen(function* () {
      const { reason } = error
      if (reason._tag !== "StatusCodeError")
        return yield* new XaiUnavailable({
          message: `xAI's ${what} failed: ${reason.message}`,
        })
      const body = yield* reason.response.text.pipe(
        Effect.orElseSucceed(() => "")
      )
      return yield* new XaiUnavailable({
        message:
          `xAI's ${what} answered ${reason.response.status}: ` +
          body.slice(0, MAX_DETAIL),
      })
    })

const timedOut = (what: string, duration: `${number} minute${"s" | ""}`) =>
  Effect.timeoutOrElse({
    duration,
    orElse: () =>
      Effect.fail(
        new XaiUnavailable({
          message: `xAI's ${what} didn't answer in ${duration}`,
        })
      ),
  })

const over = (key: Redacted.Redacted<string>) =>
  Effect.gen(function* () {
    const client = HttpClient.filterStatusOk(
      (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(HttpClientRequest.bearerToken(key))
      )
    )
    const upload = Effect.fnUntraced(function* (
      name: string,
      bytes: Uint8Array<ArrayBuffer>
    ) {
      const form = new FormData()
      form.append("purpose", "assistants")
      form.append("file", new Blob([bytes], { type: "application/pdf" }), name)
      const response = yield* client
        .execute(
          HttpClientRequest.post(`${API}/files`).pipe(
            HttpClientRequest.bodyFormData(form)
          )
        )
        .pipe(
          Effect.catchTag("HttpClientError", unavailable("upload")),
          timedOut("upload", UPLOAD_TIMEOUT)
        )
      const json = yield* response.json.pipe(
        Effect.catchTag("HttpClientError", unavailable("upload"))
      )
      return (yield* Schema.decodeUnknownEffect(Uploaded)(json).pipe(
        Effect.mapError(
          () => new XaiUnavailable({ message: "xAI's upload named no file" })
        )
      )).id
    })
    const answer = Effect.fnUntraced(function* (fileId: string) {
      const request = yield* HttpClientRequest.post(`${API}/responses`).pipe(
        HttpClientRequest.bodyJson({
          model: XAI_MODEL,
          store: false,
          input: [
            {
              role: "user",
              content: [
                { type: "input_file", file_id: fileId },
                { type: "input_text", text: PROMPT },
              ],
            },
          ],
          text: {
            format: {
              type: "json_schema",
              name: "ownership_change",
              schema: SCHEMA,
              strict: true,
            },
          },
        }),
        Effect.orDie
      )
      const response = yield* client
        .execute(request)
        .pipe(
          Effect.catchTag("HttpClientError", unavailable("answer")),
          timedOut("answer", ANSWER_TIMEOUT)
        )
      const json = yield* response.json.pipe(
        Effect.catchTag("HttpClientError", unavailable("answer"))
      )
      // A reply of another shape holds no answer to read, and no cost.
      const reply = Schema.decodeUnknownOption(Reply)(json)
      const outputs = reply._tag === "Some" ? (reply.value.output ?? []) : []
      const text = outputs
        .flatMap(({ content }) => content ?? [])
        .find(({ type }) => type === "output_text")?.text
      return {
        text: text ?? null,
        costTicks:
          reply._tag === "Some"
            ? (reply.value.usage?.cost_in_usd_ticks ?? 0)
            : 0,
      } satisfies XaiAnswer
    })
    // A file left at xAI only takes its storage: its deletion failing fails
    // no read.
    const remove = (fileId: string) =>
      client.del(`${API}/files/${fileId}`).pipe(
        timedOut("deletion", UPLOAD_TIMEOUT),
        Effect.catch((error) =>
          Effect.logWarning(`xAI kept file ${fileId}: ${error.message}`)
        )
      )
    return Xai.of({
      read: ({ name, bytes }) =>
        Effect.flatMap(upload(name, bytes), (fileId) =>
          answer(fileId).pipe(Effect.ensuring(remove(fileId)))
        ),
    })
  })

// Every read refused, sending nothing: the stage has no key.
const ONLY_PRODUCTION = Xai.of({
  read: () =>
    Effect.fail(
      new XaiUnavailable({ message: "Only Production reads with xAI" })
    ),
})

// Grok through `fetch`, with `key`, or refusing every read without one.
export const xaiWith = (key: Redacted.Redacted<string> | undefined) =>
  key === undefined
    ? Layer.succeed(Xai, ONLY_PRODUCTION)
    : Layer.effect(Xai, over(key)).pipe(Layer.provide(FetchHttpClient.layer))

// Grok with the stage's XAI_API_KEY, bound on Production only.
// Decision: crons that read outside sources run on Production only
// (apps/dashboard/docs/adr/0007-crons-that-read-outside-sources-run-on-production-only.md)
export const xaiLive = Layer.unwrap(
  Effect.map(WorkerEnv, ({ XAI_API_KEY }) =>
    xaiWith(XAI_API_KEY === undefined ? undefined : Redacted.make(XAI_API_KEY))
  )
)
