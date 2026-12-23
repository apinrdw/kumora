import { BrokerCodesCard } from "./broker-codes-card.tsx"
import { CodeListRelayCard } from "./code-list-card.tsx"
import { CorporateActionsCard } from "./corporate-actions-card.tsx"
import { DiagnosticsCard, RelayStoppedAlert } from "./diagnostics.tsx"
import { NowCard } from "./now-card.tsx"
import { TargetsCard } from "./targets-card.tsx"

// What the owner checks daily comes first, what they set once last.
export function OptionsPage() {
  return (
    <main className="mx-auto grid max-w-4xl gap-6 p-6 *:min-w-0">
      <h1 className="text-xl font-semibold">Kumora relay</h1>
      <RelayStoppedAlert />
      <NowCard />
      <BrokerCodesCard />
      <CodeListRelayCard />
      <CorporateActionsCard />
      <TargetsCard />
      <DiagnosticsCard />
    </main>
  )
}
