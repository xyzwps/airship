import { useEffect } from 'react'

/**
 * Shot-mode helpers.
 *
 * Once this went per-window, the flow is: the main process opens a window - waits for that window to
 * report ready - capturePage - closes it - next one. So only two things remain here: reporting ready,
 * and the autotest hook for apps (in autotest.ts).
 *
 * The old design switched apps inside one window by re-running loadFile with `#shot=<id>`, which hits
 * ERR_FAILED under file://; the design before that switched state inside a single window and ran into
 * events arriving before the lazy chunk had mounted. One window per app turned out to be the simplest.
 */

interface ShotCtl {
  ready(): void
  onAutotest?(cb: (payload: { app: string; path: string }) => void): () => void
  listenerReady?(app: string): void
  mark?(name: string): void
}

/**
 * Write one performance mark (only in shot mode; a no-op during a normal start).
 *
 * The main process collects marks per window and computes milliseconds relative to "this app window
 * opened", so the app side only has to speak up at key points instead of measuring time itself.
 */
export function markPerf(name: string): void {
  shotCtl()?.mark?.(name)
}

export function shotCtl(): ShotCtl | null {
  return (window as unknown as { __airshipShot?: ShotCtl }).__airshipShot ?? null
}

export const isShotMode = (): boolean => shotCtl() !== null

/** Wait one event loop turn plus a frame, so the DOM is really painted before the shot is taken */
export function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
}

/** Report ready once this window has rendered; the main process takes the screenshot when it arrives */
export function useReportShotReady(deps: unknown[]): void {
  useEffect(() => {
    const ctl = shotCtl()
    if (!ctl) return
    let cancelled = false
    void nextFrame().then(() => {
      if (!cancelled) ctl.ready()
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}
