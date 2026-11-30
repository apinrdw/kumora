import { Button } from "@ui-sdk/react/button"
import { Option, Schema } from "effect"
import { useState, type FormEvent } from "react"

import { AjaibPin, savePin } from "../worker/settings.ts"
import { SecretField } from "./fields.tsx"
import { optionsRuntime } from "./runtime.ts"
import { fieldIds } from "./states.ts"

// Ajaib's PIN, kept in this browser session only (settings.ts) and tried
// once per entry from the Ajaib tab.
export function AjaibSignIn() {
  const [pin, setPin] = useState("")
  const [error, setError] = useState("")

  const save = (event: FormEvent) => {
    event.preventDefault()
    const entered = Schema.decodeUnknownOption(AjaibPin)(pin.trim())
    if (Option.isNone(entered)) {
      setError("Enter the 6-digit PIN.")
      document.getElementById(fieldIds.pin)?.focus()
      return
    }
    void optionsRuntime.runPromise(savePin(entered.value)).then(() => {
      setPin("")
      setError("")
    })
  }

  return (
    <form
      onSubmit={save}
      className="mt-1 grid items-start gap-3 border-t pt-4 sm:grid-cols-[minmax(0,20rem)_auto]"
    >
      <SecretField
        id={fieldIds.pin}
        label="Ajaib PIN"
        showLabel="Show PIN"
        inputMode="numeric"
        value={pin}
        onValueChange={(next) => {
          setPin(next)
          setError("")
        }}
        error={error}
        hint="Optional. Kept only until Chrome closes, never sent to the dashboard. Enter it again after each Chrome start."
      />
      <Button
        type="submit"
        data-variant="solid"
        className="justify-self-start sm:mt-[1.625rem]"
      >
        Sign in
      </Button>
    </form>
  )
}
