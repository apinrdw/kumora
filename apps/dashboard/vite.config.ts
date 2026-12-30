import { defineConfig } from "vite"
import { devtools } from "@tanstack/devtools-vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

import { devKeepAlive } from "./dev-keep-alive.ts"

// Matches a module by its package's own folder. A pnpm path holds two
// node_modules, `node_modules/.pnpm/react@19.3.0/node_modules/react/index.js`,
// and only the last is followed by the bare package name.
const inPackage = (names: string) =>
  String.raw`node_modules[\\/](?:${names})[\\/]`

// React, the router and Effect in files of their own. Left to Rolldown, they
// share files with the app's code, so every Release renames them and a
// returning trader downloads them again. Never one group for all of
// node_modules: TanStack Start's client entry lives there and imports the
// app's router, so that group takes in the whole app.
//
// A group is one file that every page loads. `$initial` keeps a module that
// only some pages use out of it. A group also takes what its modules import,
// so React has the highest priority: the router's file would take it.
const libraryFiles = [
  {
    name: "react",
    // Vite's preload helper is with React because the ui-sdk files import it.
    // Left in the entry, it makes them import the entry, whose name changes
    // with every Release, and so theirs change too.
    test: new RegExp(
      String.raw`${inPackage("react|react-dom|scheduler")}|vite[\\/]preload-helper`
    ),
    priority: 3,
  },
  {
    name: "router",
    test: new RegExp(
      inPackage(
        String.raw`@tanstack[\\/](?:react-router|router-core|history|store|react-store)|seroval|seroval-plugins|use-sync-external-store|cookie-es`
      )
    ),
    tags: ["$initial" as const],
    priority: 2,
  },
  {
    name: "effect",
    test: new RegExp(inPackage("effect")),
    tags: ["$initial" as const],
    priority: 1,
  },
]

// Calls that do nothing but build a value, which Rolldown can't tell by
// itself: it keeps each one at a module's top, though no page reads the
// result, and the packages' protocols are full of them. `Schema` covers every
// call on it, so a check whose result nobody reads (a bare
// `Schema.decodeSync(...)(...)`) is dropped too: use its result. Never add
// `Effect`: that drops a bare `Effect.runSync(...)`. `Effect.fnUntraced` goes by
// its last name, since Rolldown doesn't match the dotted one.
const pureCalls = ["Schema", "fnUntraced"]

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  // Crawl every route up front: deps reached only from lazily loaded routes are
  // otherwise discovered mid-session in dev, which force-reloads the page. A
  // web worker is reached only through `new URL`, so its file is crawled too.
  optimizeDeps: { entries: ["src/routes/**/*.tsx", "src/**/*.worker.ts"] },
  plugins: [
    devtools(),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
    devKeepAlive(),
  ],
  environments: {
    client: {
      build: {
        rolldownOptions: {
          treeshake: { manualPureFunctions: pureCalls },
          output: { codeSplitting: { groups: libraryFiles } },
        },
      },
    },
  },
})

export default config
