import {
  RouterProvider,
  createMemoryHistory,
  createRouter,
} from "@tanstack/react-router"
import { renderToString } from "react-dom/server"
import { expect, it, vi } from "vitest"

import { Route } from "@/routes/__root"

// Vitest answers an empty address, which React warns about.
vi.mock("@/styles.css?url", () => ({ default: "/styles.css" }))

// Server-renders the page an address no route claims answers with.
async function firstPaint(path: string) {
  const router = createRouter({
    routeTree: Route,
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await router.load()
  return renderToString(<RouterProvider router={router} />)
}

const ENGLISH = ["The requested page could not be found.", 'href="/"'] as const
const INDONESIAN = [
  "Halaman yang Anda minta tidak ditemukan.",
  'href="/id"',
] as const

it.each([
  ["/no-such-page", "en", ENGLISH, INDONESIAN],
  ["/idx", "en", ENGLISH, INDONESIAN],
  ["/id/no-such-page", "id", INDONESIAN, ENGLISH],
  ["/id/no/such/page", "id", INDONESIAN, ENGLISH],
])("%s, which no page answers, is in %s", async (path, lang, own, other) => {
  const html = await firstPaint(path)
  expect(html).toContain(`<html lang="${lang}">`)
  for (const text of own) expect(html).toContain(text)
  for (const text of other) expect(html).not.toContain(text)
})
