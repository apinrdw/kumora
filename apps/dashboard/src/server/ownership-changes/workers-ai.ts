// Workers AI, as the ownership-change parse run asks it about an attachment
// the forms' rules can't read: our PDF reader's text of it, with the probe's
// prompt and strict JSON schema (docs/research/xai-ownership-changes/
// cfprobe.py.txt), to WORKERS_AI_MODEL through the AI binding. Only
// Production binds AI (alchemy.run.ts); without it every read is
// unavailable and nothing is sent. PROMPT or SCHEMA changing what an answer
// holds raises PROMPT_VERSION (./version.ts). Tests answer at the binding
// from the probe's recorded replies.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
import { WorkerEnv } from "@workspace/server"
import { Context, Effect, Layer, Schema } from "effect"

import { TICKS_PER_DOLLAR } from "../../lib/disclosure-run-log.ts"
import { WORKERS_AI_MODEL } from "./version.ts"

// The probe's prompt, and the sentence the Workers AI probe added: its
// models ignored the schema's date hint.
const PROMPT =
  "This is an Indonesian report of ownership or change of ownership of a " +
  "listed company's shares (POJK 4/2024). Extract every holder it reports " +
  "and each transaction. Numbers use Indonesian format: '.' groups " +
  "thousands and ',' is the decimal mark; answer plain numbers (shares as " +
  "a count, percentages as e.g. 3.44 for 3,44%). Pembelian = buy, " +
  "Penjualan = sell, anything else = other. Langsung = direct, Tidak " +
  "Langsung = indirect. Use null for anything the filing does not state; " +
  "never guess. The filing may repeat the same report in English: report " +
  "each holder once. Answer every date as YYYY-MM-DD."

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

// The most an answer may run to: the probe's longest, KETR's 37 sales, took
// ~3,000 tokens.
const MAX_TOKENS = 8192

// What the binding is sent: a chat of one message.
export interface WorkersAiInputs {
  readonly messages: ReadonlyArray<{
    readonly role: "user"
    readonly content: string
  }>
  readonly response_format: {
    readonly type: "json_schema"
    readonly json_schema: {
      readonly name: string
      readonly schema: Record<string, unknown>
      readonly strict: boolean
    }
  }
  readonly max_tokens: number
}

// The AI binding's run of WORKERS_AI_MODEL.
export type WorkersAiRun = (inputs: WorkersAiInputs) => Promise<unknown>

// An answer not given by then fails: the probe's slowest took 41 seconds.
const ANSWER_TIMEOUT = "2 minutes"

// Workers AI down, slow or refusing: the disclosure waits for the next run.
class WorkersAiUnavailable extends Schema.TaggedError<WorkersAiUnavailable>()(
  "WorkersAiUnavailable",
  { message: Schema.String }
) {}

// The stage binds no AI, so nothing was asked: the disclosure waits too, and
// it isn't Workers AI refusing.
class WorkersAiUnbound extends Schema.TaggedError<WorkersAiUnbound>()(
  "WorkersAiUnbound",
  { message: Schema.String }
) {}

// What Workers AI answered for one file: its text, null when the reply held
// none; the refusal its message carried instead, null when none; and what it
// cost, which a refusal costs too.
interface WorkersAiAnswer {
  readonly text: string | null
  readonly refusal: string | null
  // In ticks of 1e-10 USD.
  readonly costTicks: number
}

export class WorkersAi extends Context.Service<
  WorkersAi,
  {
    readonly read: (
      text: string
    ) => Effect.Effect<WorkersAiAnswer, WorkersAiUnavailable | WorkersAiUnbound>
  }
>()("dashboard/ownership-changes/WorkersAi") {}

// A chat completion, of which only the message and the usage are read. A
// strict schema's message can come as the object itself, and a model that
// refuses answers its refusal in place of content.
const Reply = Schema.Struct({
  choices: Schema.optional(
    Schema.Array(
      Schema.Struct({
        message: Schema.optional(
          Schema.Struct({
            content: Schema.optional(Schema.Unknown),
            refusal: Schema.optional(Schema.NullOr(Schema.String)),
          })
        ),
      })
    )
  ),
  usage: Schema.optional(
    Schema.Struct({
      prompt_tokens: Schema.optional(Schema.Number),
      completion_tokens: Schema.optional(Schema.Number),
      neurons: Schema.optional(Schema.Number),
    })
  ),
})

// Workers AI's price, $0.011 for 1,000 neurons, in ticks.
const TICKS_PER_NEURON = (0.011 * TICKS_PER_DOLLAR) / 1000

// WORKERS_AI_MODEL's neurons a million tokens in and out, on Workers AI's
// price list: what a reply without its neurons is counted at, so the daily
// cap still holds. 1,426 in and 839 out came to 102.58 neurons, measured.
const NEURONS_PER_INPUT_TOKEN = 31_818 / 1e6
const NEURONS_PER_OUTPUT_TOKEN = 68_182 / 1e6

const costOf = Effect.fnUntraced(function* (
  usage: (typeof Reply.Type)["usage"]
) {
  return Math.round(
    TICKS_PER_NEURON *
      (usage?.neurons ??
        (usage?.prompt_tokens ?? 0) * NEURONS_PER_INPUT_TOKEN +
          (usage?.completion_tokens ?? 0) * NEURONS_PER_OUTPUT_TOKEN)
  )
})

const textOf = Effect.fnUntraced(function* (content: unknown) {
  return typeof content === "string"
    ? content
    : typeof content === "object" && content !== null
      ? JSON.stringify(content)
      : null
})

const MAX_DETAIL = 200

const over = (run: WorkersAiRun) =>
  WorkersAi.of({
    read: (text) =>
      Effect.tryPromise({
        try: () =>
          run({
            messages: [{ role: "user", content: `${PROMPT}\n\n---\n${text}` }],
            response_format: {
              type: "json_schema",
              json_schema: {
                name: "ownership_change",
                schema: SCHEMA,
                strict: true,
              },
            },
            max_tokens: MAX_TOKENS,
          }),
        catch: (error) =>
          new WorkersAiUnavailable({
            message: `Workers AI failed: ${(error instanceof Error ? error.message : String(error)).slice(0, MAX_DETAIL)}`,
          }),
      }).pipe(
        Effect.timeoutOrElse({
          duration: ANSWER_TIMEOUT,
          orElse: () =>
            Effect.fail(
              new WorkersAiUnavailable({
                message: `Workers AI didn't answer in ${ANSWER_TIMEOUT}`,
              })
            ),
        }),
        Effect.flatMap((json) =>
          Effect.gen(function* () {
            // A reply of another shape holds no answer to read, and no cost.
            const reply = Schema.decodeUnknownOption(Reply)(json)
            if (reply._tag === "None")
              return {
                text: null,
                refusal: null,
                costTicks: 0,
              } satisfies WorkersAiAnswer
            const message = reply.value.choices?.[0]?.message
            return {
              text: yield* textOf(message?.content),
              refusal: message?.refusal?.slice(0, MAX_DETAIL) || null,
              costTicks: yield* costOf(reply.value.usage),
            } satisfies WorkersAiAnswer
          })
        )
      ),
  })

// Every read refused, sending nothing: the stage binds no AI.
const ONLY_PRODUCTION = WorkersAi.of({
  read: () =>
    Effect.fail(
      new WorkersAiUnbound({ message: "Only Production reads with Workers AI" })
    ),
})

// Workers AI through `run`, or refusing every read without it.
export const workersAiWith = (run: WorkersAiRun | undefined) =>
  Layer.succeed(WorkersAi, run === undefined ? ONLY_PRODUCTION : over(run))

// Workers AI through the stage's AI binding, bound on Production only.
export const workersAiLive = Layer.unwrap(
  Effect.map(WorkerEnv, ({ AI }) =>
    workersAiWith(
      AI === undefined
        ? undefined
        : (inputs) =>
            AI.run(WORKERS_AI_MODEL, {
              ...inputs,
              messages: [...inputs.messages],
            })
    )
  )
)
