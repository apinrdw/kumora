// The running trades behind an inferred broker (spec apinrdw/kumora#1177,
// ticket #1181): the button beside its code on a transaction, and the one
// dialog they all open, which reads the trades only then.
import { IconListDetails, IconX } from "@tabler/icons-react"
import {
  createDialogController,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog"
import { TooltipTrigger } from "@ui-sdk/react/tooltip"
import { clientRuntime } from "@workspace/client"
import type { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import type { LoaderError } from "@workspace/server/loader"
import { cn } from "@workspace/ui/lib/utils"
import { Array as Arr, Effect, Exit, Fiber } from "effect"
import {
  createContext,
  type CSSProperties,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react"

import { KButton, KIconButton } from "@/components/k/button"
import { KSkeleton } from "@/components/k/skeleton"
import { orSignInAgain } from "@/components/market-live/sign-in-again"
import { day, PLAIN_TRIGGER, type Tip } from "@/components/stocks/insider-cells"
import { lots, NONE, plain, price, tapeTime } from "@/lib/format"
import type {
  BrokerTrades,
  FiledSideKey,
} from "@/server/inferred-brokers/trades"

// What a button opens: a filed side, and the broker the page shows for it.
export interface InferredSide {
  readonly filed: typeof FiledSideKey.Encoded
  readonly broker: BrokerCode
  readonly matchedDay: WibDate
}

// Reads the trades behind a filed side's inferred broker: undefined when its
// match is no longer current.
export type ReadTrades = (
  code: StockCode,
  filed: InferredSide["filed"]
) => Effect.Effect<BrokerTrades | undefined, LoaderError>

const makeController = () => createDialogController<InferredSide>()

const Trades = createContext<ReturnType<typeof makeController> | undefined>(
  undefined
)

const SIDE = {
  buy: { label: "Buys", verb: "bought" },
  sell: { label: "Sells", verb: "sold" },
} as const satisfies Record<
  FiledSideKey["side"],
  { label: string; verb: string }
>

// Holds the dialog that every OpenTrades among `children` opens.
export function TradesDialog({
  code,
  read,
  children,
}: {
  code: StockCode
  read: ReadTrades
  children: ReactNode
}) {
  const [controller] = useState(makeController)
  return (
    <Trades value={controller}>
      {children}
      <Dialog controller={controller}>
        <DialogBackdrop />
        <DialogContent<InferredSide>
          initialFocus="content"
          className="max-h-[calc(100dvh-2rem)] w-fit max-w-[calc(100%-2rem)] min-w-[min(26rem,calc(100%-2rem))] gap-3 bg-popover px-4 pt-0 pb-4 text-[13px] leading-[18px] text-popover-foreground"
        >
          {({ payload }) =>
            payload !== undefined && (
              <Opened code={code} side={payload} read={read} />
            )
          }
        </DialogContent>
      </Dialog>
    </Trades>
  )
}

// Opens the trades behind an inferred broker.
export function OpenTrades({ side, tip }: { side: InferredSide; tip: Tip }) {
  const controller = useContext(Trades)
  if (controller === undefined) return null
  const { filed, broker } = side
  return (
    <TooltipTrigger
      controller={tip}
      payload="See the trades behind it"
      aria-label={`Trades behind ~${broker}, ${SIDE[filed.side].label.toLowerCase()} of ${Effect.runSync(day(filed.day))}`}
      className={cn(
        PLAIN_TRIGGER,
        "text-secondary-text inline-flex size-6 items-center justify-center hover:text-foreground"
      )}
      render={<DialogTrigger controller={controller} payload={side} />}
    >
      <IconListDetails aria-hidden stroke={1.75} className="size-4" />
    </TooltipTrigger>
  )
}

// The trades behind `side`, read once it opens and again when asked.
function useTrades(code: StockCode, { filed }: InferredSide, read: ReadTrades) {
  const [asked, setAsked] = useState(0)
  const [ended, setEnded] = useState<{
    readonly asked: number
    readonly exit: Exit.Exit<BrokerTrades | undefined, LoaderError>
  }>()
  useEffect(() => {
    const fiber = clientRuntime.runFork(
      orSignInAgain(read(code, filed)).pipe(
        Effect.tapCause((cause) =>
          Effect.logWarning("Broker trades not loaded", cause)
        ),
        Effect.exit,
        Effect.map((exit) => setEnded({ asked, exit }))
      )
    )
    return () => {
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [code, filed, read, asked])
  return {
    exit: ended?.asked === asked ? ended.exit : undefined,
    retry: () => setAsked((count) => count + 1),
  }
}

function Opened({
  code,
  side,
  read,
}: {
  code: StockCode
  side: InferredSide
  read: ReadTrades
}) {
  const { filed, broker, matchedDay } = side
  const { exit, retry } = useTrades(code, side, read)
  return (
    <>
      {/* Stays while the dialog scrolls. */}
      <div className="sticky top-0 flex items-start gap-3 bg-popover pt-4 pb-1">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <DialogTitle className="m-0 text-[15px] leading-5 font-semibold">
            Trades behind ~{broker}
          </DialogTitle>
          <DialogDescription className="m-0 text-[13px] leading-[18px] text-muted-foreground">
            {SIDE[filed.side].label} of {Effect.runSync(day(matchedDay))}
            {matchedDay !== filed.day &&
              `, two trading days before the ${Effect.runSync(day(filed.day))} filed`}
          </DialogDescription>
        </div>
        <DialogClose
          render={
            <KIconButton icon={IconX} label="Close" size="sm" tooltip={false} />
          }
        />
      </div>
      {exit === undefined ? (
        <KSkeleton kind="table" />
      ) : Exit.isFailure(exit) ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          The trades didn&apos;t load.
          <KButton variant="secondary" size="sm" onClick={retry}>
            Try again
          </KButton>
        </div>
      ) : exit.value === undefined ||
        exit.value.broker !== broker ||
        exit.value.matchedDay !== matchedDay ? (
        <p>
          This match has changed since the page loaded. Reload the page to see
          the current one.
        </p>
      ) : (
        <Listed read={exit.value} side={filed.side} />
      )}
    </>
  )
}

// How many of the broker's lots the filing covers. A match allows a filing a
// lot over what the broker traded, which covers nothing more.
const covers = Effect.fnUntraced(function* (
  { broker, fit, filedLots, brokerLots }: BrokerTrades,
  side: FiledSideKey["side"]
) {
  const filed = yield* lots(filedLots)
  const traded = yield* lots(brokerLots)
  const { verb } = SIDE[side]
  const where = fit === "price" ? "at the filed prices" : "that day"
  if (filedLots > brokerLots)
    return `The filing states ${filed} lots, and ${broker} ${verb} ${traded} ${where}.`
  return filedLots === brokerLots
    ? `The filing covers all ${filed} lots ${broker} ${verb} ${where}.`
    : `The filing covers ${filed} of the ${traded} lots ${broker} ${verb} ${where}.`
})

// The trades of one table. As a row's transactions, a long list takes as many
// tables side by side as fit.
const TABLE_ROWS = 20

function Listed({
  read,
  side,
}: {
  read: BrokerTrades
  side: FiledSideKey["side"]
}) {
  const { broker, brokerLots, keptLots, count, trades } = read
  const tables = Arr.chunksOf(trades, TABLE_ROWS)
  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="font-medium">{Effect.runSync(covers(read, side))}</p>
        <p className="text-muted-foreground">
          Some of these trades may be for {broker}&apos;s other clients.
        </p>
        {brokerLots > keptLots && (
          <p className="text-muted-foreground">
            {Effect.runSync(lots(brokerLots - keptLots))} of those lots are not
            listed: their trades weren&apos;t kept.
          </p>
        )}
        {count > trades.length && (
          <p className="text-muted-foreground">
            Only the first {Effect.runSync(plain(trades.length))} of{" "}
            {Effect.runSync(plain(count))} trades are listed.
          </p>
        )}
        {trades.some(({ time }) => time === undefined) && (
          <p className="text-muted-foreground">
            A dash is a time that wasn&apos;t kept.
          </p>
        )}
      </div>
      <div
        style={{ "--tables": tables.length } as CSSProperties}
        className="grid w-[calc(var(--tables)*15rem)] max-w-full min-w-full grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] items-start gap-x-8 gap-y-3"
      >
        {tables.map((each, index) => (
          <table
            key={index}
            aria-label={`Trades ${index * TABLE_ROWS + 1} to ${index * TABLE_ROWS + each.length}`}
            className="w-full"
          >
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="py-1 text-left font-[450]">
                  Time
                </th>
                <th scope="col" className="py-1 text-right font-[450]">
                  Price
                </th>
                <th scope="col" className="py-1 text-right font-[450]">
                  Lots
                </th>
              </tr>
            </thead>
            <tbody className="num">
              {each.map((trade, row) => (
                <tr key={row} className="border-b border-border">
                  <td className="py-1">
                    {trade.time === undefined
                      ? NONE
                      : Effect.runSync(tapeTime(trade.time))}
                  </td>
                  <td className="py-1 text-right">
                    {Effect.runSync(price(trade.price))}
                  </td>
                  <td className="py-1 text-right">
                    {Effect.runSync(lots(trade.lots))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
    </>
  )
}
