import { useEffect, useState, type JSX } from 'react'
import { useTheme } from '@airship/sdk'
import type { AppApi } from '@airship/contract'
import './app.css'

/** Collapse an invoke failure into the plain-language sentence: the error the backend replies with is meant for the user as-is */
function reasonOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * The app itself: the host passes `api` in as a prop, and the component only draws and computes.
 *
 * The counter does not live here — it lives in the memory of the bundled backend process
 * (`src/backend.ts`): one `get` at window open reads the current value, each click is one
 * `inc` request/reply round trip. Whether there is a backend is decided by the package shape
 * (that backend.ts sitting alongside), not by the manifest.
 *
 * Colors come from the host's CSS variables (the `var(--fg)` family) — never hardcode them.
 * The three theme levels are switched by the title bar's theme key, and `useTheme()` reads
 * whichever one has landed.
 * To touch the system, go through the matching `api.` domain — the boundary is the identity
 * gate. To touch disk, the network or a local program, add a backend.ts alongside.
 */
export default function App({ api }: { api: AppApi }): JSX.Element {
  const { resolved } = useTheme()
  const [count, setCount] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    api.backend
      .invoke<number>('get')
      .then((n) => {
        if (alive) setCount(n)
      })
      .catch((e) => {
        if (alive) setError(reasonOf(e))
      })
    return () => {
      alive = false
    }
  }, [api])

  async function bump(): Promise<void> {
    try {
      setCount(await api.backend.invoke<number>('inc'))
      setError(null)
    } catch (e) {
      setError(reasonOf(e))
    }
  }

  return (
    <div className="app">
      <h2>__APP_NAME__</h2>
      <p className="hint">
        {resolved === 'dark' ? 'Dark' : 'Light'} mode is active; colors follow the title bar's theme key.
      </p>
      <p>{count === null ? 'Loading the counter from the backend…' : `Clicked ${count} time${count === 1 ? '' : 's'}.`}</p>
      <button type="button" onClick={() => void bump()}>
        Click me
      </button>
      {error !== null && <p className="error">{error}</p>}
    </div>
  )
}
