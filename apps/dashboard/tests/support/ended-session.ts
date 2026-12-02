// A session that ended while a page was open, in a component test.
import { redirect } from "@tanstack/react-router"
import { onTestFinished, vi } from "vitest"

/** What a server function's call rejects with once the session has ended. */
export const endedSession = () =>
  Promise.reject<never>(redirect({ href: "/sign-in" }))

/** Where the test's page is sent, in place of going there. */
export const sentTo = () => {
  const assign = vi
    .spyOn(window.location, "assign")
    .mockImplementation(() => {})
  onTestFinished(() => assign.mockRestore())
  return assign
}

/** The sign-in page, to come back to the page that was open. */
export const SIGN_IN = /^\/sign-in\?redirect=/
