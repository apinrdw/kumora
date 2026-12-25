// The ownership-change parser version: both readers, the forms' rules and
// Workers AI's model with its prompt, so a change to either reads every
// ownership change again. Free of server imports, so the e2e seed writes the
// same one a read would.
//
// Decision: ownership changes are read by rules, other layouts by Workers AI
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)

// Raised whenever the rules (./forms.ts) change what they answer.
const RULES_VERSION = 1

// The model the owner approved: the best of five on the probe's disclosures.
const MODEL = "gpt-oss-120b"
export const WORKERS_AI_MODEL = `@cf/openai/${MODEL}` as const

// Raised whenever PROMPT or SCHEMA (./workers-ai.ts) changes what an answer
// holds, or the check of its share figures against the text
// (./figures-in-text.ts) what it lets through.
const PROMPT_VERSION = 1

// A new one reads every ownership change again, as rules/1+gpt-oss-120b/1.
export const OWNERSHIP_PARSER_VERSION = `rules/${RULES_VERSION}+${MODEL}/${PROMPT_VERSION}`
