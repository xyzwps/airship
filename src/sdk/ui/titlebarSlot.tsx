import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * The title-bar injection seam (SH-036).
 *
 * The band right of the app name and left of the setTitle text lane is the app's own: an app renders
 * `<TitlebarSlot>{controls}</TitlebarSlot>` somewhere inside its component tree and the controls are
 * painted into the title bar, with the app's state staying right where it was declared.
 *
 * The target element travels through a React context owned by the host tree: one host is one title
 * bar, and a suite mounts several hosts into one jsdom document, so a document-level singleton would
 * let the most recently mounted window steal the earlier window's band.
 *
 * Without a host (a bare document, a Titlebar rendered outside AirshipRoot) the slot falls back to
 * inline rendering: the controls stay on screen, they are never silently dropped.
 */

export interface TitlebarSlotHost {
  el: HTMLElement | null
  set(el: HTMLElement | null): void
  subscribe(fn: () => void): () => void
}

const SlotContext = createContext<TitlebarSlotHost | null>(null)

/** Used by the SDK host (AirshipRoot): one seam around the title bar and the app body */
export function TitlebarSlotProvider({ children }: { children: ReactNode }): JSX.Element {
  const hostRef = useRef<TitlebarSlotHost | null>(null)
  if (!hostRef.current) {
    const listeners = new Set<() => void>()
    const host: TitlebarSlotHost = {
      el: null,
      set(el) {
        if (el === host.el) return
        host.el = el
        for (const fn of [...listeners]) fn()
      },
      subscribe(fn) {
        listeners.add(fn)
        return () => {
          listeners.delete(fn)
        }
      }
    }
    hostRef.current = host
  }
  return <SlotContext.Provider value={hostRef.current}>{children}</SlotContext.Provider>
}

/** Used by the Titlebar: the stable ref that attaches the band to this tree's host */
export function useTitlebarSlotAttach(): (el: HTMLElement | null) => void {
  const host = useContext(SlotContext)
  return useCallback((el: HTMLElement | null): void => host?.set(el), [host])
}

export function TitlebarSlot({ children }: { children: ReactNode }): JSX.Element {
  const host = useContext(SlotContext)
  const [target, setTarget] = useState<HTMLElement | null>(() => host?.el ?? null)

  // A layout effect, not a plain one: the first render may reach this component before the title
  // bar's ref has run (siblings commit in tree order); swapping to the portal before paint means
  // the controls are never shown inline for one frame in a hosted window.
  useLayoutEffect(() => {
    if (!host) return
    const sync = (): void => setTarget(host.el)
    const off = host.subscribe(sync)
    sync()
    return off
  }, [host])

  if (target === null) return <>{children}</>
  return createPortal(<>{children}</>, target)
}
