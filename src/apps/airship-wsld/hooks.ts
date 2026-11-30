import { useEffect, useRef } from 'react'
import type { AppApi, ShellEvent } from '@airship/contract'

/**
 * Subscribe to events the app-shipped backend pushes back (job output chunks and exits).
 *
 * The handler is a new closure every render, while the subscription attaches once at mount:
 * a ref hands it over, so events always land in the freshest closure and never read stale state.
 */
export function useShellEvents(api: AppApi, handler: (event: ShellEvent) => void): void {
  const sink = useRef(handler)
  sink.current = handler

  useEffect(() => api.on((event) => sink.current(event)), [api])
}
