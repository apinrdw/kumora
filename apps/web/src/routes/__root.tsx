import {
  HeadContent,
  Link,
  Scripts,
  createRootRoute,
  useRouterState,
} from "@tanstack/react-router"

import { COPY, HOME, type Lang } from "@/lib/copy"
import appCss from "@/styles.css?url"

const TITLE = "KUMORA AI"
const DESCRIPTION =
  "Follow the smart money. A whale radar for the Indonesian stock exchange."
// Link previews need an absolute image URL. Production's, so Staging and
// Preview links show the same card.
const OG_IMAGE = "https://kumora-web.kumora.workers.dev/og-image.jpg"

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#1b3b78" },
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: TITLE },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:image", content: OG_IMAGE },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      {
        property: "og:image:alt",
        content: "KUMORA AI, follow the smart money",
      },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:image", content: OG_IMAGE },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.ico", sizes: "16x16 32x32 48x48" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/manifest.json" },
    ],
  }),
  notFoundComponent: NotFound,
  shellComponent: RootDocument,
})

// /id and every address under it are Indonesian; every other page is English.
const usePageLang = (): Lang =>
  useRouterState({
    select: (s) => (/^\/id(\/|$)/.test(s.location.pathname) ? "id" : "en"),
  })

function NotFound() {
  const lang = usePageLang()
  const copy = COPY[lang]
  return (
    <main className="text-foil mx-auto flex min-h-svh max-w-[1240px] flex-col items-start gap-4 px-4 py-16 sm:px-6 lg:px-10">
      <h1 className="text-[clamp(2.4rem,5.4vw,4.4rem)] leading-[0.98] font-[850] tracking-[-0.025em] [font-stretch:112%]">
        404
      </h1>
      <p className="text-[17px] leading-[1.6]">{copy.notFound}</p>
      <Link to={HOME[lang]} className="font-[650]">
        {copy.goHome}
      </Link>
    </main>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  const lang = usePageLang()
  return (
    <html lang={lang}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
