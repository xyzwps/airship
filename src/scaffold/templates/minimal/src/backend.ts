/**
 * The backend of __APP_NAME__: shipped inside the package, started by the runtime as its own process.
 *
 * Its presence is convention, not manifest: the packing pipeline compiles this file into
 * backend.js at the package root, and the runtime starts a process only when that entry is in
 * the package. Delete this file and the app has no backend.
 *
 * The wire and the rules (contract: the backend section of the airship docs):
 *   - as the **very first thing** after startup, send `{ ready: true }`; only then does the runtime feed calls in;
 *   - the runtime sends `{ seq, method, payload }`; reply `{ seq, ok: true, value }` or `{ seq, ok: false, error }`;
 *   - this counter lives in memory: when the window closes the process is torn down and the count resets.
 *     To keep the count across restarts, write to `AIRSHIP_DATA_DIR` — the todo template's backend.ts does exactly that.
 */

/** The message port given by the runtime (utilityProcess) — Electron's typings are not a template dependency, so declare just enough shape here */
interface ParentPort {
  on(event: 'message', handler: (ev: { data?: { seq?: number; method?: string } }) => void): void
  postMessage(message: unknown): void
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort

/** The counter: this app's only number, and it lives here — the frontend keeps no copy, every read hits the one in the process */
let count = 0

const handlers: Record<string, () => unknown> = {
  get: () => count,
  inc: () => ++count
}

parent.on('message', (event) => {
  const { seq, method } = event.data ?? {}
  try {
    const handler = method ? handlers[method] : undefined
    if (!handler) throw new Error(`Method the backend does not know: ${method}`)
    parent.postMessage({ seq, ok: true, value: handler() })
  } catch (e) {
    // The error sent back to the frontend is the plain-language sentence the user will hear — never a stack trace
    parent.postMessage({ seq, ok: false, error: e instanceof Error ? e.message : String(e) })
  }
})

parent.postMessage({ ready: true })
