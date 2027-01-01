import { Link, useHydrated, useRouter } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useState } from "react"

import { KButton } from "@/components/k/button"
import { kCard } from "@/components/k/styles"
import { accountChanged } from "@/lib/account-change"
import { authClient } from "@/lib/auth-client"

const linkClass = "text-[13px] text-primary"

const linkGone =
  "This link has expired or was already used, or it belongs to another account. Ask for a new one on your account page."

// Spends the delete link's token: null once the account is gone, else what
// to tell the visitor.
const spendToken = (token: string) =>
  Effect.map(
    Effect.promise(() =>
      authClient.$fetch("/delete-user/callback", {
        method: "GET",
        query: { token },
      })
    ),
    ({ error }) =>
      !error
        ? null
        : error.status === 404
          ? linkGone
          : "Couldn't delete the account. Try again."
  )

/**
 * The page the delete link opens. It asks once more before it spends the
 * token, so a mail scanner opening the link deletes nothing, and the visitor
 * sees which account goes.
 */
export function ConfirmDelete({
  email,
  token,
  canDelete,
}: {
  email: string
  token: string | undefined
  canDelete: boolean
}) {
  const hydrated = useHydrated()
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  const confirm = () => {
    if (token === undefined) return
    setPending(true)
    setFailed(null)
    clientRuntime.runFork(
      Effect.flatMap(spendToken(token), (failure) =>
        failure === null
          ? Effect.andThen(
              accountChanged(router),
              Effect.promise(() => router.navigate({ to: "/account-deleted" }))
            )
          : Effect.sync(() => {
              setPending(false)
              setFailed(failure)
            })
      )
    )
  }

  const refusal =
    token === undefined
      ? linkGone
      : canDelete
        ? null
        : "This session can't delete the account."
  return (
    <section
      aria-labelledby="delete-account"
      className={cn(kCard, "mx-auto flex max-w-lg flex-col gap-4")}
    >
      <h1 id="delete-account" className="text-xl font-semibold">
        Delete your account?
      </h1>
      <p className="text-[13px] text-muted-foreground">
        This removes <b className="text-foreground">{email}</b>, its sessions
        and its sign-in methods. It can't be undone. You can sign up again with
        the same email later.
      </p>
      {(refusal ?? failed) !== null && (
        <p role="alert" className="text-down text-[13px]">
          {refusal ?? failed}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4">
        {refusal === null && (
          <KButton
            variant="danger"
            loading={pending}
            disabled={!hydrated}
            onClick={confirm}
          >
            Delete account
          </KButton>
        )}
        <Link to="/account" className={linkClass}>
          Back to account
        </Link>
      </div>
    </section>
  )
}
