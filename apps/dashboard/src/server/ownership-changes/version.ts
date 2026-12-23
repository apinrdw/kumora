// The ownership-change parser version: the model xAI is asked with and the
// prompt's version. Free of server imports, so the e2e seed writes the same
// one a read would.
//
// Decision: ownership changes are read by Grok and checked by rules
// (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)

// The model the owner approved: it read all 32 of the probe's filings right.
export const XAI_MODEL = "grok-4.3"

// Raised whenever PROMPT or SCHEMA (./xai.ts) changes what an answer holds.
const PROMPT_VERSION = 1

// A new one reads every ownership change again.
export const OWNERSHIP_PARSER_VERSION = `${XAI_MODEL}/${PROMPT_VERSION}`
