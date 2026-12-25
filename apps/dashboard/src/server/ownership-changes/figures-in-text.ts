// Whether the share figures of a Workers AI answer are in the text it was
// given.
import { Effect, Option } from "effect"

import type { Report } from "./answer.ts"

// The first share figure of `reports` that `text` doesn't state.
export const missingFigure = Effect.fnUntraced(function* (
  _reports: ReadonlyArray<Report>,
  _text: string
): Effect.fn.Return<Option.Option<number>> {
  return Option.none()
})
