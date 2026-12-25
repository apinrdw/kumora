// A fake Workers AI for the ownership-change parse run: the AI binding's run
// behind the run's own Workers AI client (workersAiWith), answering an attachment's
// text with the reply recorded for it. The replies are the Workers AI probe's
// for gpt-oss-120b (docs/research/xai-ownership-changes/replies-workers-ai/),
// trimmed to their text and usage: fixtures/workers-ai/<name>.json. SPMA's
// two, spma-21 and spma-23, are the misread answers Production stored for its
// disclosures of 21 and 23 October 2026 (ticket apinrdw/kumora#1160), put
// back from the stored rows, holders renamed, the usage made up. A reply
// is set for a fixture's text (fixtures/<name>.txt); a text with none
// answers `{"reports":[]}`. Tests set a reply to an error (Workers AI
// refusing), a refusal in its answer, or a text of their own, and read
// `requests`.
import { assert } from "@effect/vitest"
import { Effect } from "effect"

import {
  type WorkersAiInputs,
  workersAiWith,
} from "@/server/ownership-changes/workers-ai"

import { fixtureText, readerText } from "./attachment-pdf.ts"

const RECORDED = import.meta.glob<{
  readonly output_text: string
  readonly usage: {
    readonly input_tokens: number
    readonly output_tokens: number
    readonly neurons: number
  }
}>("./fixtures/workers-ai/*.json", { import: "default", eager: true })

export type FakeReply =
  | {
      readonly text: string
      readonly usage: Readonly<Record<string, number>>
    }
  | { readonly error: string }
  // A chat completion that refuses: its message's refusal, its content
  // null.
  | {
      readonly refusal: string
      readonly usage: Readonly<Record<string, number>>
    }

// The probe's reply for fixtures/<name>.txt.
export const recorded = (name: string): FakeReply => {
  const reply = RECORDED[`./fixtures/workers-ai/${name}.json`]
  assert.isDefined(reply, name)
  return {
    text: reply.output_text,
    usage: {
      prompt_tokens: reply.usage.input_tokens,
      completion_tokens: reply.usage.output_tokens,
      neurons: reply.usage.neurons,
    },
  }
}

export interface FakeWorkersAi {
  // By fixture name.
  readonly replies: Map<string, FakeReply>
  // Every request, as the binding was sent it.
  readonly requests: Array<WorkersAiInputs>
  readonly layer: ReturnType<typeof workersAiWith>
}

const EMPTY_REPLY = {
  text: '{"reports":[]}',
  usage: { neurons: 10 },
} satisfies FakeReply

export const fakeWorkersAi = (): FakeWorkersAi => {
  const answer = (inputs: WorkersAiInputs) => {
    ai.requests.push(inputs)
    const content = inputs.messages[0]?.content ?? ""
    const reply =
      [...ai.replies].find(([name]) =>
        content.endsWith(readerText(fixtureText(name)))
      )?.[1] ?? EMPTY_REPLY
    if ("error" in reply) return Effect.fail(new Error(reply.error))
    return Effect.succeed({
      id: "chatcmpl-1",
      object: "chat.completion",
      model: "@cf/openai/gpt-oss-120b",
      choices: [
        {
          index: 0,
          message:
            "refusal" in reply
              ? { role: "assistant", content: null, refusal: reply.refusal }
              : { role: "assistant", content: reply.text },
          finish_reason: "stop",
        },
      ],
      usage: reply.usage,
    })
  }
  // As the binding answers: a promise, rejected with the error it throws.
  const run = (inputs: WorkersAiInputs) =>
    Effect.runPromise(Effect.suspend(() => answer(inputs)))
  const ai: FakeWorkersAi = {
    replies: new Map(),
    requests: [],
    layer: workersAiWith(run),
  }
  return ai
}
