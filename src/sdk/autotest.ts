import { useEffect } from 'react'
import { isShotMode } from './shot.ts'

/**
 * Automation hook for the app side.
 *
 * This used to be copied into every app by hand (the casts + the registration
 * order + the ready signal) - 26 duplicated lines across four apps. The
 * convention says an app writes business logic only, so it lives here now:
 *
 *   useAppAutotest('airship-ffmpeg', async (path) => { ...open this file... })
 *
 * The helper does two things, and the order is not interchangeable:
 *   1. call the app's handler (the file path is pushed by the main process;
 *      reading disk belongs to the app's own bundled backend)
 *   2. report listenerReady immediately after registering - the main process
 *      waits for that before it pushes events, otherwise an event lands on a
 *      lazy chunk that has not mounted yet (stepped in before, see shot.ts)
 *
 * Only active in shot mode: outside it this does nothing at all, so no branch
 * is left in app code.
 */

interface ShotCtlInternal {
  ready(): void
  onGoto(cb: (app: string | null) => void): () => void
  onAutotest?(cb: (payload: { app: string; path: string }) => void): () => void
  listenerReady?(app: string): void
}

function internalCtl(): ShotCtlInternal | null {
  return (window as unknown as { __airshipShot?: ShotCtlInternal }).__airshipShot ?? null
}

export function useAppAutotest(
  appId: string,
  handler: (path: string) => void | Promise<void>,
  onError?: (message: string) => void
): void {
  useEffect(() => {
    if (!isShotMode()) return
    const ctl = internalCtl()
    if (!ctl?.onAutotest || !ctl.listenerReady) return

    ctl.onAutotest((payload) => {
      if (payload.app !== appId) return
      void (async () => {
        await handler(payload.path)
      })().catch((err: unknown) => {
        onError?.(err instanceof Error ? err.message : String(err))
      })
    })

    ctl.listenerReady(appId)
    // Register once on mount: keeping the handler closure's dependencies stable is the caller's job
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId])
}
