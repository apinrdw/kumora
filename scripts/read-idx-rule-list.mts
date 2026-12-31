// `vp run idx:rule-list`: fails when IDX lists a newer decree than the code
// follows (idx-rule-list.mts).
import { Console, Effect } from "effect"
import { FetchHttpClient } from "effect/http"

import { RULE_DECREES } from "../packages/relay/src/rule-decrees.ts"
import { judgeRuleList } from "./idx-rule-list.mts"
import { runScript } from "./lib/run.mts"

runScript(
  Effect.gen(function* () {
    yield* judgeRuleList(RULE_DECREES)
    const decrees = Object.entries(RULE_DECREES).map((pair) => pair.join(" "))
    yield* Console.log(
      `IDX lists nothing newer than ${decrees.join(" and ")}, which the code follows.`
    )
  }).pipe(Effect.provide(FetchHttpClient.layer))
)
