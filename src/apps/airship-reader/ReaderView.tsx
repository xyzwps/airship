import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type JSX
} from 'react'
// Registers the <foliate-view> custom element; makeBook detects EPUB / MOBI / FB2 from the file header
import 'foliate-js/view.js'
import { makeBook } from 'foliate-js/view.js'
import type { AppApi } from '@airship/contract'
import { type BookProgress, type BookRecord } from './library'
import { remoteFile } from './remoteFile'

/**
 * The foliate-js reader view.
 *
 * Difference from the RN version: RN kept this logic in a separate webview and fetched bytes
 * through a base64 message bridge; in Electron the renderer already has a full DOM, so we embed
 * it directly and bytes come through one backend call (also base64 — only the channel changed
 * from a message bridge to api.backend.invoke).
 * The paging input bindings (arrow keys / space / wheel) are inherited as-is, including the
 * wheel-budget cap (wheel events pile up while the window is unfocused; dumping them all on
 * refocus would flip the book back to the beginning in one go).
 */

interface FoliateView extends HTMLElement {
  book?: {
    toc?: unknown[]
    metadata?: { title?: unknown; author?: unknown; language?: unknown }
    sections?: unknown[]
  }
  renderer?: {
    setStyles?(styles: Record<string, string>): void
    /** The already-rendered spread documents: needed when injecting the paper styles */
    getContents?(): { doc?: Document; index?: number }[]
    addEventListener(type: string, fn: (e: CustomEvent) => void): void
  }
  lastLocation?: { cfi?: string; tocItem?: { label?: unknown; href?: unknown } }
  open(book: unknown): Promise<void>
  close?(): void
  next(): Promise<void> | void
  prev(): Promise<void> | void
  goTo(target: unknown): Promise<void> | void
  goToFraction(f: number): Promise<void> | void
  addEventListener(type: string, fn: (e: Event) => void): void
}

export interface ReaderHandle {
  next(): void
  prev(): void
  goTo(target: unknown): void
  goToFraction(fraction: number): void
}

export interface TocItem {
  label: string
  href: string
  depth: number
}

/** Paper and ink: the two colors the reader paints onto each section document */
interface BookTheme {
  ink: string
  paper: string
}

interface Props {
  api: AppApi
  book: BookRecord
  theme: BookTheme
  fontScale: number
  onProgress(progress: BookProgress): void
  onToc(items: TocItem[]): void
  onReady(sectionCount: number): void
  onError(message: string): void
}

const NEXT_KEYS: Record<string, 1> = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': 1 }
const PREV_KEYS: Record<string, 1> = { ArrowLeft: 1, ArrowUp: 1, PageUp: 1, Backspace: 1 }

const WHEEL_STEP = 110
const WHEEL_GAP = 220
const WHEEL_CAP = WHEEL_STEP * 3

function labelOf(value: unknown, language: string | null): string {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    const map = value as Record<string, unknown>
    const preferred = language ? map[language] : undefined
    if (typeof preferred === 'string') return preferred
    for (const candidate of Object.values(map)) {
      if (typeof candidate === 'string') return candidate
    }
  }
  return ''
}

function flattenToc(items: unknown, depth = 0, out: TocItem[] = [], language: string | null = null): TocItem[] {
  for (const raw of (items ?? []) as { label?: unknown; href?: unknown; subitems?: unknown }[]) {
    out.push({
      label: labelOf(raw.label, language),
      href: raw.href != null ? String(raw.href) : '',
      depth
    })
    if (raw.subitems && Array.isArray(raw.subitems) && raw.subitems.length) {
      flattenToc(raw.subitems, depth + 1, out, language)
    }
  }
  return out
}

export const ReaderView = forwardRef<ReaderHandle, Props>(function ReaderView(
  { api, book, theme, fontScale, onProgress, onToc, onReady, onError },
  ref
) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<FoliateView | null>(null)
  const stateRef = useRef({ fontScale, theme })
  stateRef.current = { fontScale, theme }

  /**
   * Pins the paper and ink colors into every section document.
   *
   * `setStyles` only writes colors at the renderer layer, and EPUBs often ship CSS like
   * `body{background:#fff}`, so pages stay white in dark mode — the only thing that wins is
   * a !important rule injected into each section document.
   */
  const applyPaper = (doc: Document | null | undefined): void => {
    if (!doc || !doc.head) return
    const t = stateRef.current.theme
    let el = doc.getElementById('airship-paper') as HTMLStyleElement | null
    if (!el) {
      el = doc.createElement('style')
      el.id = 'airship-paper'
      doc.head.appendChild(el)
    }
    el.textContent = `html,body{background:${t.paper} !important;background-color:${t.paper} !important;color:${t.ink} !important;}`
  }

  const applyPaperToAll = (): void => {
    for (const content of viewRef.current?.renderer?.getContents?.() ?? []) applyPaper(content.doc)
  }

  const applyStyles = (): void => {
    const { fontScale: scale, theme: t } = stateRef.current
    viewRef.current?.renderer?.setStyles?.({
      'font-size': `${Math.round(19 * scale)}px`,
      'line-height': '1.5',
      'text-align': 'initial',
      color: t.ink,
      'background-color': t.paper
    })
  }

  useImperativeHandle(ref, () => ({
    next: () => void viewRef.current?.next(),
    prev: () => void viewRef.current?.prev(),
    goTo: (target) => void viewRef.current?.goTo(target),
    goToFraction: (f) => void viewRef.current?.goToFraction(f)
  }))

  useEffect(() => {
    applyStyles()
    applyPaperToAll()
  }, [fontScale, theme.ink, theme.paper])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    let cancelled = false
    let view: FoliateView | null = null
    let wheelAcc = 0
    let wheelTimer: ReturnType<typeof setTimeout> | null = null

    const stopWheelDrain = (): void => {
      if (wheelTimer) {
        clearTimeout(wheelTimer)
        wheelTimer = null
      }
    }

    const paging = (): boolean => Boolean(view)

    const drainWheel = (): void => {
      if (!paging()) {
        wheelAcc = 0
        stopWheelDrain()
        return
      }
      if (Math.abs(wheelAcc) < WHEEL_STEP) {
        stopWheelDrain()
        return
      }
      const forward = wheelAcc > 0
      wheelAcc -= forward ? WHEEL_STEP : -WHEEL_STEP
      void (forward ? view!.next() : view!.prev())
      wheelTimer = setTimeout(drainWheel, WHEEL_GAP)
    }

    // Which documents this book's key bindings live on; on book switch / window close we
    // unbind according to this list. The old approach used a marker on the document to avoid
    // double-binding, which left "the first-bound handler on the document forever": close one
    // book, open another, and key presses still paged the book that no longer exists.
    const bound: Array<{ doc: Document; off(): void }> = []

    const bindKeys = (doc: Document | null): void => {
      if (!doc || bound.some((b) => b.doc === doc)) return

      const onKeyDown = (event: KeyboardEvent): void => {
        if (event.ctrlKey || event.metaKey || event.altKey) return
        if (!paging()) return
        const forward = NEXT_KEYS[event.key] === 1
        if (!forward && PREV_KEYS[event.key] !== 1) return
        event.preventDefault()
        stopWheelDrain()
        wheelAcc = 0
        void (forward ? view!.next() : view!.prev())
      }

      const onWheel = (event: WheelEvent): void => {
        if (!paging()) return
        const hostWin = (event.view?.top ?? window) as Window & { __airshipWheelSeen?: WeakSet<object> }
        hostWin.__airshipWheelSeen ??= new WeakSet()
        if (hostWin.__airshipWheelSeen.has(event)) return
        hostWin.__airshipWheelSeen.add(event)

        const step = Math.abs(event.deltaY)
        if (step < 8) return
        event.preventDefault()
        if (wheelAcc !== 0 && Math.sign(wheelAcc) !== Math.sign(event.deltaY)) {
          wheelAcc = 0
          stopWheelDrain()
        }
        wheelAcc = Math.max(-WHEEL_CAP, Math.min(WHEEL_CAP, wheelAcc + event.deltaY))
        if (!wheelTimer) drainWheel()
      }

      doc.addEventListener('keydown', onKeyDown)
      doc.addEventListener('wheel', onWheel, { passive: false })
      bound.push({
        doc,
        off: () => {
          doc.removeEventListener('keydown', onKeyDown)
          doc.removeEventListener('wheel', onWheel)
        }
      })
    }

    const open = async (): Promise<void> => {
      view = document.createElement('foliate-view') as FoliateView
      viewRef.current = view
      host.append(view)

      // Must bind before open: section documents start firing load during open
      view.addEventListener('load', (e) => {
        const detail = (e as CustomEvent).detail as { doc?: Document } | undefined
        bindKeys(detail?.doc ?? null)
        applyPaper(detail?.doc)
      })

      bindKeys(document)

      // EPUB and MOBI take the same road: hand out a "read bytes by range" file; all parsing
      // happens in the rendering library. The library copy is located by id; fetching bytes is
      // the job of the backend shipped with the package.
      await view.open(remoteFile(api, { id: book.id }, book.size, book.title))

      if (cancelled) return

      view.renderer?.addEventListener('relocate', (e) => {
        const detail = e.detail as { index?: number; fraction?: number }
        const cfi = view?.lastLocation?.cfi ?? null
        onProgress({
          section: detail.index ?? 0,
          fraction: detail.fraction ?? 0,
          cfi,
          updatedAt: new Date().toISOString()
        })
      })

      applyStyles()

      const language =
        typeof view.book?.metadata?.language === 'string'
          ? (view.book.metadata.language as string)
          : (Object.keys((view.book?.metadata?.language ?? {}) as object)[0] ?? null)
      onToc(flattenToc(view.book?.toc, 0, [], language))

      const target = book.progress?.cfi ?? book.progress?.section ?? 0
      await Promise.resolve(view.goTo(target)).catch(() => undefined)

      if (!cancelled) onReady(view.book?.sections?.length ?? 0)
    }

    open().catch((err: unknown) => {
      if (!cancelled) onError(err instanceof Error ? err.message : String(err))
    })

    return () => {
      cancelled = true
      stopWheelDrain()
      for (const b of bound) b.off()
      bound.length = 0
      view?.close?.()
      view?.remove()
      viewRef.current = null
    }
    // Re-open only on book switch; font size / theme go through applyStyles, not a new view
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, api])

  return <div ref={hostRef} className="reader-view selectable" />
})
