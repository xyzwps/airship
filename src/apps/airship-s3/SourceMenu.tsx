import { type JSX } from 'react'
import { useDict } from '@airship/app-kit'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@airship/components'
import { Icon } from '@iconify/react'
import { STR } from './lang.ts'
import type { Source } from './connection.ts'
import './icons.ts'

/**
 * The source button in the top bar: closed it reads which source is current; open it is a
 * column of sources with 「Add source」 (a plus in front) as the last row.
 *
 * The shared DropdownMenu parts carry the popup: Radix owns the open/close machinery
 * (outside click, Escape, the pick-closes-the-list rule of CM-015), and the list is mounted
 * as a portal on the document — which the test harness reads as on-screen content.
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
  onOpen,
  onPick,
  onAdd
}: {
  sources: Source[]
  currentName: string
  open: boolean
  onOpen: (next: boolean) => void
  onPick: (name: string) => void
  onAdd: () => void
}): JSX.Element {
  const { t } = useDict(STR)

  return (
    <div className="s3__menu">
      <DropdownMenu open={open} onOpenChange={onOpen}>
        <DropdownMenuTrigger
          type="button"
          className="s3__menu-btn"
          data-test="sources-toggle"
          data-value={currentName}
        >
          <span className="s3__menu-current">{currentName === '' ? t('menu.noSource') : currentName}</span>
          <Icon icon="lucide:chevron-down" width="12" height="12" aria-hidden="true" />
        </DropdownMenuTrigger>

        <DropdownMenuContent align="start" className="s3__menu-panel">
          {sources.map((s) => (
            <DropdownMenuItem
              key={s.name}
              data-test={`pick:${s.name}`}
              data-value={s.name}
              aria-label={s.name}
              className={`s3__menu-row${s.name === currentName ? ' s3__menu-row--on' : ''}`}
              onSelect={() => onPick(s.name)}
            >
              <span className="s3__menu-label">{s.name}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem
            data-test="sources-add"
            data-value="add"
            aria-label={t('src.add')}
            className="s3__menu-row s3__menu-add"
            onSelect={onAdd}
          >
            <Icon icon="lucide:plus" width="14" height="14" aria-hidden="true" />
            {t('src.add')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
