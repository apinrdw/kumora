// One search param as a route's `validateSearch` parses it: Investor Tides'
// (investor-tides-search.ts) and Investor Harbor's (investor-harbor-search.ts).
import { Effect, Option, Schema } from "effect"

// `raw` parsed by `schema`, undefined when it doesn't parse.
export const field = <S extends Schema.Decoder<unknown>>(
  schema: S,
  raw: unknown
) =>
  Effect.sync((): S["Type"] | undefined =>
    Option.getOrUndefined(Schema.decodeUnknownOption(schema)(raw))
  )
