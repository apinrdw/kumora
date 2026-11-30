import { Button } from "@ui-sdk/react/button"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Effect } from "effect"
import { useEffect, useState, type FormEvent } from "react"

import { loadSettings, saveSettings } from "../worker/settings.ts"
import { SecretField } from "./fields.tsx"
import { settingsFromForm } from "./form.ts"
import { optionsRuntime } from "./runtime.ts"
import { fieldIds } from "./states.ts"

const EXTRA_URL_ID = "extra-target-url"

// Both targets' tokens and the extra target's URL, stored in one write.
export function TargetsCard() {
  const [productionToken, setProductionToken] = useState("")
  const [extraUrl, setExtraUrl] = useState("")
  const [extraToken, setExtraToken] = useState("")
  const [urlError, setUrlError] = useState("")
  const [message, setMessage] = useState("")

  useEffect(() => {
    void optionsRuntime.runPromise(loadSettings).then((settings) => {
      setProductionToken(settings.productionToken)
      setExtraUrl(settings.extra?.origin ?? "")
      setExtraToken(settings.extra?.token ?? "")
    })
  }, [])

  // An edit makes the last save's answer stale.
  const edit = (set: (value: string) => void) => (value: string) => {
    set(value)
    setMessage("")
    setUrlError("")
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    void optionsRuntime
      .runPromise(
        settingsFromForm({ productionToken, extraUrl, extraToken }).pipe(
          Effect.flatMap(saveSettings),
          Effect.as(""),
          Effect.catchTag("InvalidDashboardUrl", () =>
            Effect.succeed(
              "Enter the extra target's dashboard URL, such as https://kumora-dashboard-staging.kumora.workers.dev."
            )
          )
        )
      )
      .then((error) => {
        setUrlError(error)
        setMessage(error === "" ? "Saved." : "")
        if (error !== "") document.getElementById(EXTRA_URL_ID)?.focus()
      })
  }

  return (
    // The form's own check is settingsFromForm, so the browser's is off.
    <form noValidate onSubmit={save}>
      <Card>
        <CardHeader>
          <CardTitle>Targets</CardTitle>
          <CardDescription>
            Production is always relayed, to {__PRODUCTION_DASHBOARD__}. A
            failing extra target never affects it.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <SecretField
              id={fieldIds.production}
              label="Production ingest token"
              showLabel="Show Production token"
              value={productionToken}
              onValueChange={edit(setProductionToken)}
            />
          </div>
          <Field invalid={urlError ? true : undefined}>
            <FieldLabel>Extra target URL</FieldLabel>
            <Input
              id={EXTRA_URL_ID}
              type="url"
              autoComplete="off"
              placeholder="https://kumora-dashboard-staging.kumora.workers.dev"
              value={extraUrl}
              onValueChange={(value) => edit(setExtraUrl)(value)}
            />
            <FieldDescription>
              Optional: Staging, a Preview or a Dev stage. Leave empty for none.
            </FieldDescription>
            {urlError && <FieldError match>{urlError}</FieldError>}
          </Field>
          <SecretField
            id={fieldIds.extra}
            label="Extra target ingest token"
            showLabel="Show extra target token"
            value={extraToken}
            onValueChange={edit(setExtraToken)}
          />
          <div className="flex items-center gap-4 sm:col-span-2">
            <Button type="submit" data-variant="solid">
              Save
            </Button>
            <p role="status">{message}</p>
          </div>
        </CardContent>
      </Card>
    </form>
  )
}
