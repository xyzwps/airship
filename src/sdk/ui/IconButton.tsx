import { type JSX, type MouseEvent } from 'react'

/**
 * The icon button (a rendering piece on the SDK side, used directly by apps): the UI draws only the
 * glyph, and the action name is carried by the hover text and the accessible name.
 *
 * Text buttons fill the row (six rows each with a "start" button leave nothing but buttons), and an
 * icon gives the horizontal space back. The price is that screen-reader and keyboard users cannot see
 * what it is, so `title` and `aria-label` are **mandatory**, not optional - see
 * `src/apps/specs/app-model.md` and the same clause in the wsld specs.
 */

export type IconName = 'back' | 'refresh' | 'start' | 'stop' | 'restart' | 'remove' | 'detail' | 'logs'

export function Glyph({ name }: { name: IconName }): JSX.Element {
  const box = { width: 17, height: 17, viewBox: '0 0 16 16', 'aria-hidden': true } as const
  const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
  switch (name) {
    case 'back':
      // arrow pointing left: one level up
      return (
        <svg {...box}>
          <path d="M6.6 3.4 2.6 8l4 4.6M3 8h10.2" {...stroke} />
        </svg>
      )
    case 'start':
      // play triangle
      return (
        <svg {...box}>
          <path d="M5.2 3.1v9.8L13 8Z" {...stroke} />
        </svg>
      )
    case 'stop':
      return (
        <svg {...box}>
          <rect x="3.6" y="3.6" width="8.8" height="8.8" rx="1" {...stroke} />
        </svg>
      )
    case 'restart':
      // an arc with an arrowhead; the vertical bar at the top is what separates it from "refresh"
      return (
        <svg {...box}>
          <path d="M13 8a5 5 0 1 1-1.5-3.6" {...stroke} />
          <path d="M12.9 1.9v2.9h-2.9" {...stroke} />
          <path d="M8 1.6v1.6" {...stroke} />
        </svg>
      )
    case 'remove':
      // trash can
      return (
        <svg {...box}>
          <path d="M2.8 4.3h10.4M6.4 4.3V2.8h3.2v1.5" {...stroke} />
          <path d="M4.2 4.3l.7 8.4h6.2l.7-8.4" {...stroke} />
          <path d="M6.8 6.6v4M9.2 6.6v4" {...stroke} />
        </svg>
      )
    case 'detail':
      // an i inside a circle
      return (
        <svg {...box}>
          <circle cx="8" cy="8" r="6.2" {...stroke} />
          <path d="M8 7.1v4" {...stroke} />
          <path d="M8 4.6v.1" {...stroke} strokeWidth={1.7} />
        </svg>
      )
    case 'logs':
      // three lines of text
      return (
        <svg {...box}>
          <path d="M3 4.2h10M3 8h10M3 11.8h7" {...stroke} />
        </svg>
      )
    default:
      // refresh: two arcs, each with an arrowhead
      return (
        <svg {...box}>
          <path d="M13.2 6.2A5.4 5.4 0 0 0 3.4 5.1" {...stroke} />
          <path d="M2.8 9.8a5.4 5.4 0 0 0 9.8 1.1" {...stroke} />
          <path d="M3.5 2.4v2.8H6.3M12.5 13.6v-2.8h-2.8" {...stroke} />
        </svg>
      )
  }
}

export interface IconButtonProps {
  icon: IconName
  /** Both the hover text and the accessible name read this: say what the button does, including the command line when that matters */
  label: string
  /** The name a suite uses to find the button (data-test kept: once icons replace labels it is steadier than visible text) */
  testId: string
  danger?: boolean
  disabled?: boolean
  /** The tab-style usage where the selected state has to be drawn */
  on?: boolean
  /** Position-dependent modifier (for instance the one at the end of a row must not shrink) */
  className?: string
  onClick: (e: MouseEvent<HTMLButtonElement>) => void
}

export function IconButton({ icon, label, testId, danger, disabled, on, className, onClick }: IconButtonProps): JSX.Element {
  const cls = ['icon-btn', className ?? '', danger ? 'icon-btn--danger' : '', on ? 'icon-btn--on' : ''].filter(Boolean).join(' ')
  return (
    <button
      type="button"
      className={cls}
      data-test={testId}
      title={label}
      aria-label={label}
      aria-pressed={on === undefined ? undefined : on}
      disabled={disabled}
      onClick={onClick}
    >
      <Glyph name={icon} />
    </button>
  )
}
