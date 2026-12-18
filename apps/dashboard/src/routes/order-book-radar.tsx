import { createFileRoute, redirect } from "@tanstack/react-router"

// The Order Book Sonar's path until Dec 2026, when Market Ocean took its
// scanner. A kept link opens the Sonar pane; the page itself gates access.
export const Route = createFileRoute("/order-book-radar")({
  beforeLoad: () => {
    throw redirect({
      to: "/market-ocean",
      search: { market: "sonar" },
      replace: true,
    })
  },
})
