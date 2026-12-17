import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type JSX } from 'react'
import { useDict } from '@airship/app-kit'
import { HELP, type HelpKey } from './help'
import { STR } from './lang'
import { HelpDemo } from './HelpDemos'

/**
 * The ? beside a parameter: hover it and you get "what it does" and "what it costs".
 *
 * These rules are the hard part of this piece, all nailed down in the code:
 *   - The file is named HelpTip, not Help: Windows' case-insensitivity would resolve `./Help` onto the copy file `help.ts`
 *   - The card is `position: fixed`: the panels scroll themselves, and absolute positioning would have `overflow` clip half the card off
 *   - The question mark and the card are one hot zone: moving the pointer from the mark onto the card does not count as leaving
 *     (the GAP of air between them is why a grace tick is kept after leaving — if the other side catches it in time, the card stays);
 *     the card therefore eats the mouse, and its text can be selected
 *   - It is a pure icon button, so `aria-label` and `role="tooltip"` are mandatory; keyboard Tab onto it shows the card too
 */

const GAP = 8
const EDGE = 8
/** The GAP of air between mark and card takes time to cross: within this beat, if the other side catches the pointer, the card stays */
const LEAVE_MS = 160

/**
 * A question mark in a circle. The stroke style follows the SDK's IconButton glyph family (same width,
 * same round caps), so it reads as kin to the circled-i "details" buttons.
 */
function QuestionGlyph(): JSX.Element {
  const box = { width: 15, height: 15, viewBox: '0 0 16 16', 'aria-hidden': true } as const
  const stroke = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round'
  } as const
  return (
    <svg {...box}>
      <circle cx="8" cy="8" r="6.4" {...stroke} />
      <path d="M6.3 6.3a1.8 1.8 0 1 1 3.4.9c-.5.7-1.65 1.1-1.65 2.3" {...stroke} />
      <path d="M8.05 12.1v.1" {...stroke} strokeWidth={1.8} />
    </svg>
  )
}

/** Where the card sits, whether it flipped, and how far the caret is from the card's left edge */
export interface Where {
  left: number
  top: number
  caretX: number
  side: 'below' | 'above'
}

/**
 * This is the whole placement arithmetic — inputs are all numbers, so it can be verified with pure numbers (VC-081).
 * Vertically go below first; if the card does not fit below, flip above and the caret moves from the card's top edge to its bottom.
 * Horizontally center on the mark; when the viewport squeezes the card aside, the caret must find the mark's column again.
 */
export function placeCard(
  btn: { left: number; top: number; bottom: number; width: number },
  size: { w: number; h: number },
  view: { w: number; h: number }
): Where {
  const cx = btn.left + btn.width / 2
  const below = btn.bottom + GAP
  const flip = size.h > 0 && below + size.h > view.h - EDGE
  const left = Math.min(Math.max(cx - size.w / 2, EDGE), Math.max(EDGE, view.w - size.w - EDGE))
  // 14 is the minimum distance that pulls the caret clear of the rounded corner: even pinned to the edge it must read as an arrow, not a card corner
  const caretX = Math.min(Math.max(cx - left, 14), Math.max(14, size.w - 14))
  return { left, top: flip ? Math.max(EDGE, btn.top - GAP - size.h) : below, caretX, side: flip ? 'above' : 'below' }
}

export function Help({ k }: { k: HelpKey }): JSX.Element {
  const { t } = useDict(STR)
  const entry = HELP[k]
  const title = t(`help.${k}.title`)
  const btn = useRef<HTMLButtonElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const timer = useRef<number | null>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<Where | null>(null)

  const stop = (): void => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }

  /** The pointer lands on either side, mark or card: that counts as "still reading" — cancel the grace tick */
  const stay = useCallback((): void => {
    stop()
    setOpen(true)
  }, [])

  /** Leaving this side: do not collapse yet, wait one beat — if the pointer catches the other side the card stays, otherwise it goes */
  const leaveSoon = useCallback((): void => {
    stop()
    timer.current = window.setTimeout(() => {
      timer.current = null
      setOpen(false)
    }, LEAVE_MS)
  }, [])

  /** Place the card by the button: centered horizontally, below first; flip above when it does not fit; the caret always points at the mark */
  const place = useCallback((): void => {
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    // The button scrolled out of the viewport; pinning the card to an edge would be meaningless
    if (r.bottom < 0 || r.top > window.innerHeight) {
      setOpen(false)
      return
    }
    const w = card.current?.offsetWidth ?? 320
    const h = card.current?.offsetHeight ?? 0
    setPos(
      placeCard(
        { left: r.left, top: r.top, bottom: r.bottom, width: r.width },
        { w, h },
        { w: window.innerWidth, h: window.innerHeight }
      )
    )
  }, [])

  // Render one frame at 0,0 to measure the height, then move into place within the same layout pass — done before paint, no visible jump
  useLayoutEffect(() => {
    if (open) place()
  }, [open, place])

  // While hovered, a window resize or any layer of scroll moves the button: the card re-places along, and collapses if it loses contact (scrolled out of view)
  useEffect(() => {
    if (!open) return
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, place])

  // On unmount, clear the unfinished grace tick so it never setState on a dead component
  useEffect(() => stop, [])

  return (
    <>
      <button
        ref={btn}
        type="button"
        className="vcp__help"
        data-help={k}
        aria-label={t('help.aria', { title })}
        aria-describedby={open ? `vcp-help-${k}` : undefined}
        onMouseEnter={stay}
        onMouseLeave={leaveSoon}
        onFocus={stay}
        onBlur={leaveSoon}
      >
        <QuestionGlyph />
      </button>
      {open && (
        <div
          ref={card}
          id={`vcp-help-${k}`}
          data-help={k}
          role="tooltip"
          className={`vcp__help-card selectable vcp__help-card--${pos?.side ?? 'below'}`}
          style={
            {
              left: pos?.left ?? 0,
              top: pos?.top ?? 0,
              '--caret-x': `${pos?.caretX ?? 0}px`
            } as CSSProperties
          }
          onMouseEnter={stay}
          onMouseLeave={leaveSoon}
        >
          <div className="vcp__help-title">{title}</div>
          <div className="vcp__help-line">
            <span className="vcp__help-tag">{t('help.what')}</span>
            <span>{t(`help.${k}.what`)}</span>
          </div>
          <div className="vcp__help-line">
            <span className="vcp__help-tag">{t('help.cost')}</span>
            <span>{t(`help.${k}.cost`)}</span>
          </div>
          {entry.demo && <HelpDemo name={entry.demo} />}
        </div>
      )}
    </>
  )
}
