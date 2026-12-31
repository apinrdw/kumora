// Builds the dashboard's client half in memory, for the page-modules check in
// scripts/repo-checks.mts. It is here because Vite is this workspace's
// dependency. The server half needs Alchemy's Cloudflare plugin, which only a
// deploy adds, so a plain `vite build` fails; the client half doesn't.
import { relative, resolve } from "node:path"
import { gzipSync } from "node:zlib"
import { Effect, Schema } from "effect"
import { createBuilder, type Plugin } from "vite"

const dashboard = resolve(import.meta.dirname, "..")
const root = resolve(dashboard, "../..")

class ClientBuildFailed extends Schema.TaggedError<ClientBuildFailed>()(
  "ClientBuildFailed",
  { reason: Schema.String }
) {
  override get message() {
    return `The dashboard's client build failed: ${this.reason}`
  }
}

const repoPath = (id: string) => relative(root, id)

export const buildDashboardClient = Effect.tryPromise({
  try: async () => {
    const importers = new Map<string, Array<string>>()
    const readImporters: Plugin = {
      name: "read-importers",
      generateBundle() {
        for (const id of this.getModuleIds())
          importers.set(
            repoPath(id),
            (this.getModuleInfo(id)?.importers ?? []).map(repoPath)
          )
      },
    }
    const builder = await createBuilder({
      root: dashboard,
      logLevel: "warn",
      build: { write: false },
      plugins: [readImporters],
    })
    const client = builder.environments["client"]
    if (client === undefined) throw new Error("Vite has no client environment")
    const built = await builder.build(client)
    if ("on" in built) throw new Error("Vite started a watcher")
    const files = [built]
      .flat()
      .flatMap(({ output }) => output)
      .flatMap((file) =>
        file.type !== "chunk"
          ? []
          : [
              {
                name: file.fileName,
                isEntry: file.isEntry,
                // A route's late part; the rest of the route is in the entry.
                route: file.facadeModuleId?.includes("?tsr-split=")
                  ? repoPath(file.facadeModuleId.replace(/\?.*$/, ""))
                  : undefined,
                gzipBytes: gzipSync(file.code).length,
                imports: file.imports,
                // A module that left no code is not loaded.
                modules: Object.entries(file.modules)
                  .filter(([, { renderedLength }]) => renderedLength > 0)
                  .map(([id]) => repoPath(id)),
              },
            ]
      )
    return { files, importers }
  },
  catch: (cause) =>
    new ClientBuildFailed({
      reason: cause instanceof Error ? cause.message : String(cause),
    }),
})
