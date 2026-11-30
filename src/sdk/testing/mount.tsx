import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { JSX, ReactNode } from 'react'
import { TestAirship } from './testAirship.ts'
import type { AirshipBridge } from '@airship/contract'

/**
 * The UI mounter: renders the real app into jsdom, then asserts and clicks in terms of
 * "what the user can see".
 *
 * It deliberately pulls in no third-party testing library and keeps only these actions -
 * a spec asks for "which sentence is readable, what a click turns it into", not for query
 * selectors. The quoted UI strings below are the dago app's own text, kept verbatim because
 * that is what the app paints:
 *
 *   const m = mountUi(<DagogoApp api={fake.api} />, { fake })
 *   expect(m.text()).toContain('Nothing here yet. Write one above and press Enter.')
 *   await m.type('Note a to-do here, press Enter to add', '晨跑')
 *   await m.press('Add')
 *   expect(m.text()).toContain('晨跑')
 *
 * React needs `IS_REACT_ACT_ENVIRONMENT`; asynchronous chains (settings read and probing after
 * startup) go through settle(), which drains microtasks and timers before an assertion runs.
 */

type AnyWindow = typeof globalThis & {
  airship: AirshipBridge
  IS_REACT_ACT_ENVIRONMENT: boolean
  navigator: { clipboard: ClipboardRecorder }
}

const w = globalThis as unknown as AnyWindow
w.IS_REACT_ACT_ENVIRONMENT = true

/**
 * The clipboard stand-in: the clipboard is not on the bridge (a window is a browser anyway), but
 * jsdom has no `navigator.clipboard`, so a suite that wants to pin "the sentence the UI handed
 * out" needs somewhere that remembers. There is a way to make both the read and the write fail.
 */
export interface ClipboardRecorder {
  /** The last sentence the app wrote (what readText answers with) */
  text: string
  /** When set, the next writeText / readText rejects with it */
  failWith: string | null
}

function installClipboard(): ClipboardRecorder {
  const clip: ClipboardRecorder = { text: '', failWith: null }
  const maybeThrow = (): void => {
    if (clip.failWith !== null) {
      const why = clip.failWith
      clip.failWith = null
      throw new Error(why)
    }
  }
  Object.defineProperty(w, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      ...w.navigator,
      clipboard: {
        writeText: async (text: string) => {
          maybeThrow()
          clip.text = text
        },
        readText: async () => {
          maybeThrow()
          return clip.text
        }
      }
    }
  })
  return clip
}

export interface MountOptions {
  /** The app-side contract stand-in; when given it is attached to window.airship */
  fake?: TestAirship
  /** A "really delete this?" confirm dialog in the app; the suite hands back a fixed answer */
  confirm?: boolean
}

export interface Mount {
  container: HTMLElement
  fake: TestAirship | null
  /** Stand-in for the browser-native clipboard (the app neither reads nor writes it through the bridge) */
  clipboard: ClipboardRecorder
  /** Visible text of the whole tree */
  text(): string
  /** Find an element by visible text (exact match after trimming, innermost hit first) */
  byText(label: string): HTMLElement
  allByText(label: string): HTMLElement[]
  /** Whether this sentence is present (button labels, captions, error bars all count) */
  has(label: string): boolean
  press(label: string): Promise<void>
  pressIn(selector: string): Promise<void>
  /** Dragged over a region, not released yet */
  dragOver(selector: string): Promise<void>
  /** Release: drop these files into that region */
  dropFiles(selector: string, files: File[]): Promise<void>
  /** Type into an input and fire change (found by placeholder, aria-label or id) */
  type(where: string, value: string): Promise<void>
  /** Pick one option of a select */
  select(where: string, value: string): Promise<void>
  /** Find a control by name */
  field(name: string): HTMLElement | null
  key(keyName: string, target?: HTMLElement): Promise<void>
  /** Drain the asynchronous chain (settings read, probing, queue progress) */
  settle(rounds?: number): Promise<void>
  html(): string
  unmount(): void
}

export async function mountUi(node: ReactNode, opts: MountOptions = {}): Promise<Mount> {
  const clip = installClipboard()
  if (opts.fake) w.airship = opts.fake
  if (opts.confirm !== undefined) {
    const answer = opts.confirm
    Object.defineProperty(globalThis, 'confirm', { value: () => answer, configurable: true, writable: true })
  }

  const container = document.createElement('div')
  document.body.appendChild(container)
  let root: Root | null = createRoot(container)

  const mount: Mount = {
    container,
    fake: opts.fake ?? null,
    clipboard: clip,
    text: () => container.textContent ?? '',
    html: () => container.innerHTML,
    has: (label) => matches(label).length > 0,
    byText: (label) => {
      const hit = matches(label)
      if (hit.length === 0) throw new Error(`the UI does not show "${label}". visible text:\n${trim(container.textContent ?? '')}`)
      return hit[0]!
    },
    allByText: (label) => matches(label),
    /** Click by CSS selector: a pure icon button has no visible text, so this is the only way */
    pressIn: async (selector: string) => {
      const el = container.querySelector(selector)
      if (!el) throw new Error(`no ${selector} in the UI. current HTML:\n${trim(container.innerHTML)}`)
      await act(async () => {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      await mount.settle()
    },
    /**
     * The two halves of a drag-in: dragover (not released yet) and drop (released).
     *
     * jsdom has no DataTransfer, so one carrying only files is built and attached - the suite checks
     * "what the UI says after receiving a drop", not how a browser delivers the event.
     */
    dragOver: async (selector: string) => {
      const el = container.querySelector(selector)
      if (!el) throw new Error(`no ${selector} in the UI. current HTML:\n${trim(container.innerHTML)}`)
      await act(async () => {
        el.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }))
      })
      await mount.settle()
    },
    dropFiles: async (selector: string, files: File[]) => {
      const el = container.querySelector(selector)
      if (!el) throw new Error(`no ${selector} in the UI. current HTML:\n${trim(container.innerHTML)}`)
      await act(async () => {
        const ev = new Event('drop', { bubbles: true, cancelable: true })
        Object.defineProperty(ev, 'dataTransfer', { value: { files } })
        el.dispatchEvent(ev)
      })
      await mount.settle()
    },
    press: async (label) => {
      const el = mount.byText(label)
      await act(async () => {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      await mount.settle()
    },
    type: async (where, value) => {
      const el = findField(where)
      await act(async () => {
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement
        const setter = Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set
        setter?.call(el, value)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })
    },
    select: async (where, value) => {
      const el = findField(where)
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
        setter?.call(el, value)
        el.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await mount.settle()
    },
    field: (name) => {
      const byId = container.querySelector(`[data-test="${name}"]`)
      if (byId) return byId as HTMLElement
      return container.querySelector(`[aria-label="${name}"]`) as HTMLElement | null
    },
    key: async (keyName, target) => {
      const el = target ?? (container.querySelector('input') ?? container)
      await act(async () => {
        el.dispatchEvent(
          new KeyboardEvent('keydown', { key: keyName, code: keyName, bubbles: true, cancelable: true })
        )
      })
      await mount.settle()
    },
    settle: async (rounds = 6) => {
      for (let i = 0; i < rounds; i++) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0))
        })
      }
    },
    unmount: () => {
      root?.unmount()
      root = null
      container.remove()
    }
  }

  /** Find elements: exact match first, then containment; when one sentence hits several places, innermost first */
  function matches(label: string): HTMLElement[] {
    const wanted = label.trim()
    const all = Array.from(container.querySelectorAll<HTMLElement>('*'))
    const exact = all.filter((el) => visibleText(el) === wanted)
    if (exact.length > 0) return deepestFirst(exact)
    const partial = all.filter((el) => visibleText(el).includes(wanted))
    return deepestFirst(partial)
  }

  function visibleText(el: HTMLElement): string {
    // only this node's own text (repeated text from children would break the exact match)
    return Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent ?? '')
      .join('')
      .trim()
  }

  function deepestFirst(list: HTMLElement[]): HTMLElement[] {
    return list
      .filter((el) => !list.some((other) => other !== el && el.contains(other)))
      .concat(list.filter((el) => list.some((other) => other !== el && el.contains(other))))
  }

  function findField(where: string): HTMLElement {
    const el =
      container.querySelector<HTMLElement>(`[placeholder="${where}"]`) ??
      container.querySelector<HTMLElement>(`[aria-label="${where}"]`) ??
      container.querySelector<HTMLElement>(`#${where}`)
    if (!el) throw new Error(`no input control found for "${where}". current HTML:\n${trim(container.innerHTML)}`)
    return el
  }

  void (node as JSX.Element)
  // The first render goes through one async act: the promise chains started inside effects resolve in
  // that pass, so later state updates do not land outside act (React warns about that)
  await act(async () => {
    root?.render(node)
  })
  // Promises in effects (theme read, settings read) land in the next act pass, leaving no act warning
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
    })
  }

  return mount
}

function trim(s: string, max = 600): string {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}
