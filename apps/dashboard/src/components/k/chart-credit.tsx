// The notice Lightweight Charts' licence asks of a page that hides the
// library's logo: its name, linked to TradingView, and its copyright.
// Decision: the logo is hidden only where ChartCredit is shown
// (apps/dashboard/docs/adr/0175-a-chart-hides-the-library-logo-only-under-chartcredit.md)
export function ChartCredit() {
  return (
    <p className="text-[11px] text-muted-foreground">
      <a
        href="https://www.tradingview.com/"
        className="hover:text-foreground"
        target="_blank"
        rel="noreferrer"
      >
        TradingView Lightweight Charts™
      </a>{" "}
      / Copyright (с) 2025 TradingView, Inc.
    </p>
  )
}
