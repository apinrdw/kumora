# Client

The browser side of the apps' Effect code: one runtime, and the stores live data reaches rows through. Words from `apps/dashboard/GLOSSARY.md`: **stock code**, **Day state**; from `packages/relay/GLOSSARY.md`: **book figures**.

## Language

**Client runtime**:
The `ManagedRuntime` over the client layer, `clientRuntime`. Event handlers and stores run their Effects through it. A store is built by running `makeCodeStore` in it, and later runs its source with the services it captured there.

**Client layer**:
The services the client runtime provides, `clientLayer`. It does no I/O when built, so importing it during SSR is safe. It holds the frame scheduler alone, since every page loads it: a service that only some pages need goes in a runtime of theirs, such as the dashboard's market runtime.

**Code store**:
One kind of value for every stock code on a page, an index under its stock code (`TN.IHSG`), as one map that `useSyncExternalStore` reads: the Day state store holds each code's Day state, the book figures store its book figures. An update replaces only its own code's value, and listeners fire at most once per animation frame. It runs its source only while something subscribes.
_Avoid_: quote store, feed store, Day state store (for the store itself, which holds book figures too)

**Source**:
The Stream of updates a code store runs: Market Ocean's viewer socket, or a recorded day replayed to the replay cursor. Tables and rows never know which one feeds them.
_Avoid_: feed (for the Stream)
