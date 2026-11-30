import { useEffect, useRef, type JSX } from 'react'
import { useDict } from '@airship/sdk'
import { Icon } from '@iconify/react'
import { STR } from './lang.ts'
import type { Source } from './connection.ts'
import './icons.ts'

/**
 * The source button in the top bar: closed it reads which source is current; open it is a
 * column of sources with 「Add source」 (a plus in front) as the last row.
 *
 * A row reads only the name — host and port parked on the right would stretch every row,
 * and recognizing a source is exactly a matter of the name the user gave it; the button and
 * the column are both pinned to the left rail's width (looks belong to the screenshot
 * walkthrough, not the book). The current one carries a highlight; one click switches
 * endpoints. Deletion is not here — it lives under 「Connection settings」.
 *
 * With no source at all the button reads 「No endpoint connected yet」, and the open column
 * holds only 「Add source」.
 */
export function SourceMenu({
  sources,
  currentName,
  open,
  onToggle,
  onPick,
  onAdd
}: {
  sources: Source[]
  currentName: string
  open: boolean
  onToggle: () => void
  onPick: (name: string) => void
  onAdd: () => void
}): JSX.Element {
  const { t } = useDict(STR)
  const root = useRef<HTMLDivElement | null>(null)

  // Clicking anywhere outside this button and its panel collapses the panel
  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent): void => {
      if (!root.current?.contains(event.target as Node)) onToggle()
    }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open, onToggle])

  return (
    <div className="s3__menu" ref={root}>
      <button type="button" className="s3__menu-btn" data-test="sources-toggle" aria-expanded={open} onClick={onToggle}>
        <span className="s3__menu-current">{currentName === '' ? t('menu.noSource') : currentName}</span>
        <Icon icon="lucide:chevron-down" width="12" height="12" aria-hidden="true" />
      </button>

      {open ? (
        <div className="s3__menu-panel">
          {sources.map((s) => (
            <button
              key={s.name}
              type="button"
              className={`s3__menu-row${s.name === currentName ? ' s3__menu-row--on' : ''}`}
              data-test={`pick:${s.name}`}
              onClick={() => onPick(s.name)}
            >
              <span className="s3__menu-label">{s.name}</span>
            </button>
          ))}
          <button type="button" className="s3__menu-row s3__menu-add" data-test="sources-add" onClick={onAdd}>
            <Icon icon="lucide:plus" width="14" height="14" aria-hidden="true" />
            {t('src.add')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
