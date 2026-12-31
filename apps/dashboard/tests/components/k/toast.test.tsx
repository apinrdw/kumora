import { renderToStaticMarkup } from "react-dom/server"
import { expect, test } from "vitest"

import { KToast } from "@/components/k/toast"

test("a toast's close button is named in English", () => {
  const html = renderToStaticMarkup(
    <KToast tone="info" title="Saved" onDismiss={() => {}} />
  )
  expect(html).toContain('aria-label="Dismiss"')
})
