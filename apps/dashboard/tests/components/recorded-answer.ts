// How the dashboard's loads fail in a test: the errors the real client makes
// of a GET that isn't answered 200, and the sign-in page a 401 opens. The GET
// is the sectors', which no test of a recorded day replaces.
import { fetchSectors } from "@workspace/client"
import { Effect } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { vi } from "vitest"

const getting = (client: HttpClient.HttpClient) =>
  Effect.andThen(
    Effect.provideService(fetchSectors, HttpClient.HttpClient, client),
    Effect.die("the answer was meant to fail")
  )

/** A recorded day GET answered with `status`: a 401, or a fault. */
export const answered = (status: number) =>
  getting(
    HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(request, new Response("", { status }))
      )
    )
  )

/** A recorded day GET that never reached the Worker. */
export const unreached = getting(
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({ request }),
      })
    )
  )
)

/** The addresses the page is sent to by a full load. */
export const pagesOpened = () => {
  const opened: Array<string> = []
  vi.spyOn(window.location, "assign").mockImplementation((href) => {
    opened.push(String(href))
  })
  return opened
}
