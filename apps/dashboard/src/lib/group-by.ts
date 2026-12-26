import { Effect } from "effect"

/** `items` by `keyOf`, each group in their order. */
export const groupBy = <A>(
  items: ReadonlyArray<A>,
  keyOf: (item: A) => string
) =>
  Effect.sync(() => {
    const groups = new Map<string, Array<A>>()
    for (const item of items) {
      const key = keyOf(item)
      const group = groups.get(key)
      if (group === undefined) groups.set(key, [item])
      else group.push(item)
    }
    return groups
  })
