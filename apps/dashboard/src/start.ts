import { createCsrfMiddleware, createStart } from "@tanstack/react-start"
import { loaderErrorAdapter } from "@workspace/server/loader"

// Start checks by itself that a server function's request comes from the
// app's own pages only in an app without this file, so it is named here.
const ownPagesOnly = createCsrfMiddleware({
  filter: ({ handlerType }) => handlerType === "serverFn",
})

export const startInstance = createStart(() => ({
  requestMiddleware: [ownPagesOnly],
  serializationAdapters: [loaderErrorAdapter],
}))
