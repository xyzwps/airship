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
  /** What the user sees: the app subtree plus whatever a portal put on body (picker list, modal panel) */
  text(): string
  /** Find an element by visible text (exact match after trimming, innermost hit first) */
  byText(label: string): HTMLElement
  allByText(label: string): HTMLElement[]
  /** Whether this sentence is present (button labels, captions, error bars all count) */
  has(label: string): boolean
  /**
   * One element by CSS selector, read the way the user sees the screen: the app subtree first, then
   * whatever a portal put on body (a modal panel, its backdrop layer). `container.querySelector` misses
   * those, so a control that lives in a popup is named through here instead.
   */
  find(selector: string): HTMLElement | null
  /** Every element that selector answers with, in the same union order */
  findAll(selector: string): HTMLElement[]
  press(label: string): Promise<void>
  pressIn(selector: string): Promise<void>
  /** Dragged over a region, not released yet */
  dragOver(selector: string): Promise<void>
  /** Release: drop these files into that region */
  dropFiles(selector: string, files: File[]): Promise<void>
  /** Type into an input and fire change (found by placeholder, aria-label or id) */
  type(where: string, value: string): Promise<void>
  /** Pick one option of a picker or one item of a menu */
  select(where: string, value: string): Promise<void>
  /**
   * The labels a popup lists, in the order it lists them. A native `select` answers from its
   * `option` children; a shared picker or menu only mounts its list while open, so the harness opens
   * it, reads the list and closes it again - the same words the user sees when they pull it down.
   */
  options(where: string): Promise<string[]>
  /**
   * What a picker currently answers with: the internal value and the label shown on screen. Both
   * shapes are read the way the user sees them - a native `select` from its selected `option`,
   * a shared picker from the trigger, which carries the label as its text and the value as
   * `data-value`.
   */
  selected(where: string): { value: string; label: string }
  /**
   * Whether an on/off control is on. A native `input[type=checkbox|radio]` answers through
   * `.checked`; the shared checkbox / switch / segmented key (Radix) answers through
   * `aria-checked`, `aria-pressed` or `data-state` - either way it is the state the user sees.
   */
  checked(where: string): boolean
  /** Put an on/off control into the wanted state by clicking it; no click when it already is there */
  check(where: string, on?: boolean): Promise<void>
  /** Whether a control is greyed out */
  disabled(where: string): boolean
  /** Find a control by name */
  field(name: string): HTMLElement | null
  key(keyName: string, target?: HTMLElement): Promise<void>
  /** Drain the asynchronous chain (settings read, probing, queue progress) */
  settle(rounds?: number): Promise<void>
  html(): string
  unmount(): void
}

export async function mountUi(node: ReactNode, opts: MountOptions = {}): Promise<Mount> {
  installDomGaps()
  const clip = installClipboard()
  if (opts.fake) w.airship = opts.fake
  if (opts.confirm !== undefined) {
    const answer = opts.confirm
    Object.defineProperty(globalThis, 'confirm', { value: () => answer, configurable: true, writable: true })
  }

  const container = document.createElement('div')
  document.body.appendChild(container)
  let root: Root | null = createRoot(container)
  // Radix parts (picker list, modal panel) render into portals appended to document.body, outside
  // `container` — removing the container alone would leave them mounted for the next case.
  const bodyBefore = new Set(Array.from(document.body.children))
  /**
   * The nodes the app appended to body since this mount: the portals. What the user sees is the
   * container plus those, so every reader below searches (and reads) the union - a modal's sentence
   * is on screen even though it lives outside the app's own subtree.
   */
  const surfaces = (): HTMLElement[] => [
    container,
    ...Array.from(document.body.children).filter((node): node is HTMLElement => !bodyBefore.has(node))
  ]
  /** Query the union the way a user sees it: the app subtree first, then whatever a portal added.
   * A modal's backdrop layer is appended to the body itself, so it is a surface, not a descendant of one. */
  function query<T extends Element>(selector: string): T | null {
    for (const surface of surfaces()) {
      const hit = surface.querySelector<T>(selector)
      if (hit) return hit
    }
    for (const surface of surfaces()) {
      if (surface.matches(selector)) return surface as unknown as T
    }
    return null
  }
  function queryAll<T extends Element>(selector: string): T[] {
    const nested = surfaces().flatMap((surface) => Array.from(surface.querySelectorAll<T>(selector)))
    const self = surfaces().filter((surface) => surface.matches(selector)) as unknown as T[]
    return [...nested, ...self]
  }

  const mount: Mount = {
    container,
    fake: opts.fake ?? null,
    clipboard: clip,
    text: () => surfaces().map((surface) => surface.textContent ?? '').join(' '),
    html: () => container.innerHTML,
    has: (label) => matches(label).length > 0,
    byText: (label) => {
      const hit = matches(label)
      if (hit.length === 0) throw new Error(`the UI does not show "${label}". visible text:\n${trim(mount.text())}`)
      return hit[0]!
    },
    allByText: (label) => matches(label),
    /** Click by CSS selector: a pure icon button has no visible text, so this is the only way */
    pressIn: async (selector: string) => {
      const el = query<HTMLElement>(selector)
      if (!el) throw new Error(`no ${selector} in the UI. current HTML:\n${trim(container.innerHTML)}`)
      await act(async () => {
        tap(el)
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
      const el = query(selector)
      if (!el) throw new Error(`no ${selector} in the UI. current HTML:\n${trim(container.innerHTML)}`)
      await act(async () => {
        el.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }))
      })
      await mount.settle()
    },
    dropFiles: async (selector: string, files: File[]) => {
      const el = query(selector)
      if (!el) throw new Error(`no ${selector} in the UI. current HTML:\n${trim(container.innerHTML)}`)
      await act(async () => {
        const ev = new Event('drop', { bubbles: true, cancelable: true })
        Object.defineProperty(ev, 'dataTransfer', { value: { files } })
        el.dispatchEvent(ev)
      })
      await mount.settle()
    },
    find: (selector) => query<HTMLElement>(selector),
    findAll: (selector) => queryAll<HTMLElement>(selector),
    press: async (label) => {
      const el = mount.byText(label)
      await act(async () => {
        tap(el)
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
    /**
     * Pick one option of a picker.
     *
     * Two shapes coexist while the apps migrate: a native `select` still gets the value setter plus a
     * change event; the shared `SelectField` (Radix) opens its listbox in a portal on document.body,
     * so the harness does what a pointer does — press the trigger, release on the option carrying
     * `data-value`. A trigger that opens on keyboard only is covered by the Enter retry.
     */
    select: async (where, value) => {
      const el = findField(where)
      if (el instanceof HTMLSelectElement) {
        await act(async () => {
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
          setter?.call(el, value)
          el.dispatchEvent(new Event('change', { bubbles: true }))
        })
        await mount.settle()
        return
      }
      const option = () =>
        Array.from(
          document.querySelectorAll<HTMLElement>(
            `[role="option"][data-value="${value}"], [role="menuitem"][data-value="${value}"]`
          )
        ).pop() ?? null
      await act(async () => {
        firePointer(el, 'pointerdown')
      })
      await mount.settle()
      if (!option()) {
        await act(async () => {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
        })
        await mount.settle()
      }
      const item = option()
      if (!item) {
        throw new Error(
          `select("${where}", "${value}"): no option with data-value="${value}" is reachable. ` +
            `picker html:\n${trim(el.outerHTML)}\nportal html:\n${trim(document.body.innerHTML, 900)}`
        )
      }
      await act(async () => {
        // The item is clicked rather than pressed-and-released: Radix routes a release on an option
        // through its own pointer bookkeeping, which a synthetic sequence does not fill the way a
        // real drag does. The click path is the one the keyboard takes too.
        item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
      })
      await mount.settle()
    },
    options: async (where) => {
      const el = findField(where)
      if (el instanceof HTMLSelectElement) {
        return Array.from(el.options).map((o) => (o.textContent ?? '').trim())
      }
      await act(async () => {
        firePointer(el, 'pointerdown')
      })
      await mount.settle()
      const read = () =>
        Array.from(
          document.querySelectorAll<HTMLElement>('[role="option"], [role="menuitem"]')
        ).map((o) => (o.textContent ?? '').trim())
      const labels = read()
      // Close it again: an open listbox would leave its option words in the text the next assertion reads
      await act(async () => {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
      })
      await mount.settle()
      if (read().length > 0) {
        await act(async () => {
          firePointer(el, 'pointerdown')
        })
        await mount.settle()
      }
      return labels
    },
    selected: (where) => {
      const el = findField(where)
      if (el instanceof HTMLSelectElement) {
        return { value: el.value, label: (el.selectedOptions[0]?.textContent ?? '').trim() }
      }
      return { value: el.dataset.value ?? '', label: (el.textContent ?? '').trim() }
    },
    checked: (where) => {
      const el = findField(where)
      if (el instanceof HTMLInputElement) return el.checked
      const state =
        el.getAttribute('aria-checked') ?? el.getAttribute('aria-pressed') ?? el.dataset.state ?? ''
      return state === 'true' || state === 'checked' || state === 'on'
    },
    check: async (where, on) => {
      const want = on ?? !mount.checked(where)
      if (mount.checked(where) === want) return
      const el = findField(where)
      await act(async () => {
        tap(el)
      })
      await mount.settle()
    },
    disabled: (where) => {
      const el = findField(where)
      if (el instanceof HTMLInputElement) return el.disabled
      return el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true'
    },
    field: (name) => query<HTMLElement>(`[data-test="${name}"]`) ?? query<HTMLElement>(`[aria-label="${name}"]`),
    key: async (keyName, target) => {
      const el = target ?? (query('input') ?? container)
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
      // A second sweep would strip the body nodes a *later* mount owns: tests that unmount early and
      // mount again (the "reopen" cases) end up with the next window's container and popups removed under it.
      if (root === null) return
      root.unmount()
      root = null
      container.remove()
      for (const node of Array.from(document.body.children)) {
        if (!bodyBefore.has(node) && node.parentNode === document.body) node.remove()
      }
    }
  }

  /** Find elements: exact match first, then containment; when one sentence hits several places, innermost first */
  function matches(label: string): HTMLElement[] {
    const wanted = label.trim()
    const all = queryAll<HTMLElement>('*')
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
      query<HTMLElement>(`[data-test="${where}"]`) ??
      query<HTMLElement>(`[placeholder="${where}"]`) ??
      query<HTMLElement>(`[aria-label="${where}"]`) ??
      query<HTMLElement>(`#${where}`)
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

/**
 * jsdom gaps Radix needs: pointer capture and scrollIntoView are called by the listbox, and their
 * absence (or jsdom's "not implemented" throw) would look like a broken component in every suite.
 */
function installDomGaps(): void {
  const proto = Element.prototype as Element & {
    hasPointerCapture?: (id: number) => boolean
    setPointerCapture?: (id: number) => void
    releasePointerCapture?: (id: number) => void
  }
  proto.hasPointerCapture = () => false
  proto.setPointerCapture = () => {}
  proto.releasePointerCapture = () => {}
  proto.scrollIntoView = () => {}
}

/** One pointer press or release: jsdom may not carry PointerEvent, and React only needs the event name */
/**
 * One real press, in the order a browser dispatches it.
 *
 * A bare `click` stopped being enough once the shared parts arrived: Radix opens a menu on
 * pointerdown and switches a tab on mousedown plus focus, so a click-only press reads to those
 * controls as nothing happening.
 */
function tap(el: HTMLElement): void {
  firePointer(el, 'pointerdown')
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
  el.focus()
  el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }))
  firePointer(el, 'pointerup')
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
}

function firePointer(el: EventTarget, type: 'pointerdown' | 'pointerup'): void {  const Ctor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent
  const ev = new Ctor(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons: type === 'pointerdown' ? 1 : 0
  }) as Event & { pointerType?: string; pointerId?: number }
  // Set unconditionally: a PointerEvent built without the option reports pointerType as an empty
  // string, and Radix's picker only selects on release when it reads "mouse".
  Object.defineProperty(ev, 'pointerType', { value: 'mouse', configurable: true })
  Object.defineProperty(ev, 'pointerId', { value: 1, configurable: true })
  el.dispatchEvent(ev)
}

function trim(s: string, max = 600): string {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}
