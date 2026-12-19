// The period a band's report is of (spec apinrdw/kumora#790, "Side panel").
import type { WibDate } from "@workspace/relay"

import type { BandSection } from "@/lib/investor-harbor"
import { dayDateLabel, monthLabel } from "@/lib/stock-page-display"

// A trading day or an above-1% month.
export const periodLabel = (band: BandSection["band"], date: WibDate) =>
  band === "5%" ? dayDateLabel(date) : monthLabel(date)
