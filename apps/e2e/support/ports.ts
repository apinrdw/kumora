import { APPS, DEV_PORT_VARIABLES, devPort } from "@workspace/deploy"
import * as ConfigProvider from "effect/ConfigProvider"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"

import { freePorts } from "./free-ports"

/**
 * Gives each app of this e2e run a free port, once, where
 * playwright.config.ts first loads this, and keeps them in the environment,
 * so the dev servers (through turbo's dev passThroughEnv) and every test
 * worker read the same ones (packages/deploy/src/target.ts devPort). A port
 * already set stays, once devPort itself accepts it, so devPort cannot fail
 * later on it.
 */
const unset = APPS.filter((app) => {
  const variable = DEV_PORT_VARIABLES[app]
  const value = process.env[variable]
  if (!value) return true
  // A provider of its own: the default one copies the environment on first
  // use, which here would be before the free ports below are set.
  const check = devPort(app).pipe(
    Effect.provideService(
      ConfigProvider.ConfigProvider,
      ConfigProvider.fromEnv()
    )
  )
  if (Exit.isFailure(Effect.runSyncExit(check)))
    throw new Error(
      `${variable}=${JSON.stringify(value)} is not a port. Set it to an integer from 1 to 65535, or unset it for a free port.`
    )
  return false
})
if (unset.length > 0) {
  // Not a port the other app was given, which nothing listens on yet.
  const preset = APPS.flatMap(
    (app) => process.env[DEV_PORT_VARIABLES[app]] || []
  )
  const ports = freePorts(unset.length, preset)
  unset.forEach((app, i) => {
    process.env[DEV_PORT_VARIABLES[app]] = ports[i]
  })
}
