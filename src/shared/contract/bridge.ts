/**
 * The one source of every `AirshipBridge` rejection wording.
 *
 * These sentences go to the user (error bars, logs), and the booklets pin
 * them verbatim (src/runtime/specs/bridge.md). The interface lives here; the
 * two sides that speak it are the main process (ipc.ts, backendHost.ts) and
 * the test double (@airship/sdk's TestAirship). Both must
 * reference this file — written separately, you get "tests green while the
 * real window reads a different sentence". Wording that is not part of this
 * interface lives elsewhere: app.ts / registryRules.ts / packageRules.ts for
 * manifest and registration rules, runtime/main/messages.ts for direct-run,
 * @airship/cli's installer.mjs for the installer.
 */

/** Claimed identity does not match the window's owner */
export const identityMismatch = (owner: string, claimed: string): string =>
  `Identity mismatch: this window belongs to ${owner}, it cannot call as ${claimed}`

/** The caller is not a window registered by the runtime */
export const unknownSender = (): string => 'Rejected: the caller is not a window registered by the runtime'

/** The settings scope argument is not a string */
export const needScopeString = (): string => 'The settings scope must be a string'

/** The app id is not in the manifest */
export const unknownApp = (id: string): string => `Unknown app id: ${id}`

/* -------- backend wordings (package-root backend.js convention ↔ api.backend) -------- */

/** api.backend was called although the package has no backend.js: state the convention */
export const backendAbsent = (app: string): string =>
  `${app} ships no backend program: the package root needs backend.js — put a src/backend.ts or src/backend.js in the source project and packing will include it`

/** The backend process exited before answering (crashed or killed) */
export const backendExited = (method: string): string =>
  `The backend exited mid-flight; ${method} never got an answer (the next call starts a fresh one)`

/** The backend did not report ready within the time limit */
export const backendNotReady = (app: string, seconds: number): string =>
  `${app}'s backend never reported ready within ${seconds}s: the backend entry must first send the runtime { ready: true }`

/** One call timed out (the process is alive, this method never answers) */
export const backendNoAnswer = (method: string, seconds: number): string =>
  `The backend never answered within ${seconds}s: ${method} (the call was cancelled; the backend process stays up — a late answer is dropped)`

/** The argument must be a non-empty string */
export const needString = (label: string, got: unknown): string =>
  `${label} must be a non-empty string, got ${JSON.stringify(got)}`

/** The bridge got no result envelope back */
export const noResult = (channel: string): string => `${channel} failed (the main process returned no result)`
