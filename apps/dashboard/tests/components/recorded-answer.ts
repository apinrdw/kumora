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

/** A recorded day GET whose 200 answer breaks off before its end. */
export const cutShort = getting(
  HttpClient.make((request) =>
    Effect.sync(() =>
      HttpClientResponse.fromWeb(
        request,
        new Response(
          new ReadableStream({
            start: (body) => body.error(new TypeError("network error")),
          })
        )
      )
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
