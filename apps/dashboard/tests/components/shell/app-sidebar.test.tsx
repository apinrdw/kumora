import { describe, expect, test } from "vitest"

import { renderAt } from "../../support/render-at"
import { AppSidebar } from "@/components/shell/app-sidebar"

const viewer = {
  name: "Ayu Lestari",
  email: "ayu@example.com",
  features: ["market-live", "account"],
  impersonating: false,
} as const

describe("AppSidebar", () => {
  test("shows a member the Market group, without Admin", async () => {
    const html = await renderAt("/", () => <AppSidebar viewer={viewer} />)
    expect(html).toContain(">Market<")
    expect(html).toMatch(/<a title="Market Ocean"[^>]*href="\/market-ocean"/)
    expect(html).not.toContain(">Admin<")
    expect(html).not.toContain('title="Accounts"')
  })

  test("shows an admin the Admin group", async () => {
    const admin = {
      ...viewer,
      features: [...viewer.features, "admin"],
    } as const
    const html = await renderAt("/", () => <AppSidebar viewer={admin} />)
    expect(html).toContain(">Admin<")
    expect(html).toMatch(/<a title="Accounts"[^>]*href="\/admin\/users"/)
  })

  test("the brand links home", async () => {
    const html = await renderAt("/", () => <AppSidebar viewer={viewer} />)
    expect(html).toMatch(/<a[^>]*href="\/"[^>]*><img/)
  })

  test("makes no claim about the market, and gives its disclaimer in English", async () => {
    const html = await renderAt("/", () => <AppSidebar viewer={viewer} />)
    expect(html).not.toMatch(/market open|09\.00/i)
    expect(html).toContain(
      "AI analysis is decision support, not individual investment advice."
    )
  })

  test("the user menu shows the signed-in account", async () => {
    const html = await renderAt("/", () => <AppSidebar viewer={viewer} />)
    expect(html).toContain("Ayu Lestari")
    expect(html).toContain("ayu@example.com")
    expect(html).toContain(">AL<")
  })
})
