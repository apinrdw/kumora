// Production reads of Investor Harbor, captured on 17 Dec 2026 (spec
// apinrdw/kumora#1053, "Testing Decisions"): BBCA, BBRI and GOTO, PT Dwimuria (a
// holder) and BCA Sekuritas (a custodian). JSON drops the keys whose value is
// `undefined`, which the read's schema requires, so each is cast after them.
import { Effect } from "effect"

import { investorHarborView } from "@/lib/investor-harbor"
import type { InvestorHarborRead } from "@/server/holdings/investor-harbor-schema"

import bcaSekuritas from "./bca-sekuritas.json"
import bbca from "./bbca.json"
import bbri from "./bbri.json"
import dwimuria from "./dwimuria.json"
import goto from "./goto.json"

const READS = { bbca, bbri, goto, dwimuria, bcaSekuritas }

export const readOf = (name: keyof typeof READS) =>
  ({
    registerReport: undefined,
    unreadReport: undefined,
    splits: [],
    ...READS[name],
  }) as unknown as InvestorHarborRead

export const viewOf = (name: keyof typeof READS) =>
  Effect.runSync(investorHarborView(readOf(name)))
