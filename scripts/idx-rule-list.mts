// Whether IDX's trading-rule list holds a decree newer than the ones the code
// follows (issue apinrdw/kumora#1330). `vp run idx:rule-list`
// (read-idx-rule-list.mts) runs it, once a day in
// .github/workflows/idx-rule-list.yml.
import { Effect, Schema } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"

import { CheckFailed } from "./lib/check.mts"

// www.idx.id, as every other read of IDX: www.idx.co.id answers a script with
// a Cloudflare challenge.
const RULE_LIST_URL =
  "https://www.idx.id/primary/Regulation/GetTradingRegulations?lang=id"

const RuleList = Schema.Array(
  Schema.Struct({
    NumberOfDecree: Schema.String,
    Description: Schema.String,
    Attachment: Schema.String,
  })
)

// "II-A Kep-00186/BEI/12-2026": the rule, then its decree's number, month and
// year.
const decreeNumber =
  /^\s*([IVX]+-[A-Z]+\d*)\s+(Kep-(\d{5})\/BEI\/(0[1-9]|1[0-2])-(\d{4}))\s*$/

const unread = Effect.fnUntraced(function* (findings: ReadonlyArray<string>) {
  return yield* new CheckFailed({
    summary:
      "Could not read IDX's trading-rule list, so whether a newer decree is out is not known:",
    findings,
  })
})

const readDecree = Effect.fnUntraced(function* (text: string) {
  const [, rule, decree, number, month, year] = decreeNumber.exec(text) ?? []
  if (rule === undefined || decree === undefined)
    return yield* unread([`"${text}" is not a rule and its decree number`])
  // Zero-padded, so it orders as a string.
  return { rule, decree, order: `${year}-${month}-${number}` }
})

// One request and no second try: a refusal ends the run.
// Decision: the owner accepted IDX's terms-of-use exposure for its automated reads
// (apps/dashboard/docs/adr/0009-the-owner-accepted-idx-s-terms-of-use-exposure.md)
const fetchRuleList = Effect.gen(function* () {
  const client = yield* HttpClient.HttpClient
  const response = yield* client.execute(
    HttpClientRequest.get(RULE_LIST_URL, {
      headers: { "user-agent": "rule-list-check/1.0" },
      acceptJson: true,
    })
  )
  const type = response.headers["content-type"] ?? "no content type"
  if (response.status !== 200)
    return yield* unread([`IDX answered ${response.status} (${type})`])
  return yield* response.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(RuleList)),
    Effect.catch((error) =>
      unread([
        `IDX answered 200 (${type}), but not with the list: ${error.message}`,
      ])
    )
  )
}).pipe(
  Effect.timeout("1 minute"),
  Effect.catchIf(
    (error) => !(error instanceof CheckFailed),
    (error) => unread([`IDX didn't answer: ${error.message}`])
  )
)

// `decrees` holds the decree the code follows, by rule. Another rule's decree
// is no concern of the code's, but one with an unreadable number may be.
export const judgeRuleList = Effect.fn("judgeRuleList")(function* (
  decrees: Readonly<Record<string, string>>
) {
  const listed = yield* Effect.forEach(yield* fetchRuleList, (entry) =>
    Effect.map(readDecree(entry.NumberOfDecree), (read) => ({
      ...entry,
      ...read,
    }))
  )
  const newer: Array<string> = []
  const missing: Array<string> = []
  for (const [rule, decree] of Object.entries(decrees)) {
    const followed = yield* readDecree(`${rule} ${decree}`)
    const ofRule = listed.filter((entry) => entry.rule === rule)
    for (const entry of ofRule)
      if (entry.order > followed.order)
        newer.push(
          `${rule} ${entry.decree} (${entry.Description}), where the code follows ${decree}: ${entry.Attachment}`
        )
    if (!ofRule.some((entry) => entry.order >= followed.order))
      missing.push(
        `it lacks ${rule} ${decree}, which the code follows, or any newer one`
      )
  }
  if (newer.length > 0)
    return yield* new CheckFailed({
      summary:
        "IDX lists a newer decree than the code follows. Read it, then see packages/relay/src/rule-decrees.ts:",
      findings: [...newer, ...missing],
    })
  if (missing.length > 0) return yield* unread(missing)
})
