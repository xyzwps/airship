import { type JSX } from 'react'
import { useDict } from '@airship/app-kit'
import { Button, Spinner } from '@airship/components'
import { Icon } from '@iconify/react'
import { STR } from './lang.ts'
import { formatSize, formatTime } from './display.ts'
import type { ObjectRow } from './backendStore.ts'
import './icons.ts'

/**
 * The middle column: breadcrumb + the object table for the current level + footer (path and paging).
 *
 * A row carries only what identifies the object (name, size, time); actions hang on icon
 * buttons at the row's end — text buttons would fill every column, and a few dozen rows
 * each with four buttons would leave nothing but buttons. Icon buttons must ship a hover
 * title and an accessible name: a hard rule of this repository.
 *
 * Clicking a row = selecting it (details and preview on the right); clicking a directory
 * row enters it. A directory row carries a single delete button — directories and buckets
 * have no rename API on an endpoint, so the rename button only hangs on object rows
 * (criterion OS-050 in the book).
 *
 * Row numbers count per batch: each batch starts at 1, and directory rows count as rows
 * (criterion OS-057). Paging lives in the footer, pinned to the bottom of the column (only
 * the table scrolls): 「Previous page」, 「M on this page」, 「Next page」.
 * A batch draws exactly the rows the endpoint returned (take them as they come, criteria
 * OS-059~061) — `MaxKeys` counts keys, not rows, so the row count is not exact and the
 * footer cannot read out "page N"; it reads only how many rows this batch holds.
 * The first batch cannot press 「Previous page」; without a forward token from the endpoint,
 * 「Next page」 cannot be pressed.
 *
 * `loading` is the spinner that arrives 200ms late (looks only, not in the book): it covers
 * the table only while listing runs past 200ms — on a fast network the data returns early
 * and it never flickers.
 */
export function ObjectsView({
  bucket,
  prefix,
  trail,
  rows,
  pageIndex,
  hasNext,
  busy,
  loading,
  selectedKey,
  creating,
  onEnterPrefix,
  onCrumb,
  onPrev,
  onNext,
  onSelect,
  onDownload,
  onCopyLink,
  onRename,
  onDelete,
  onDeleteDir,
  onUpload,
  onNewDir
}: {
  bucket: string
  prefix: string
  trail: string[]
  rows: ObjectRow[]
  /** Which batch of this level we are on (0-based); only decides whether 「Previous page」 is pressable */
  pageIndex: number
  hasNext: boolean
  busy: boolean
  /** Whether the spinner covers: the parent passes "listing is running" 200ms late, so it stays false on fast networks */
  loading: boolean
  selectedKey: string | null
  /** Whether the create inline bar is open: when it is, 「New directory」 must not be clickable again */
  creating: boolean
  onEnterPrefix: (key: string) => void
  onCrumb: (index: number) => void
  onPrev: () => void
  onNext: () => void
  onSelect: (row: ObjectRow) => void
  onDownload: (row: ObjectRow) => void
  onCopyLink: (row: ObjectRow) => void
  onRename: (row: ObjectRow) => void
  onDelete: (row: ObjectRow) => void
  onDeleteDir: (row: ObjectRow) => void
  onUpload: () => void
  onNewDir: () => void
}): JSX.Element {
  const { t } = useDict(STR)
  return (
    <section className="s3__objects">
      <div className="s3__crumbs">
        <button type="button" className="s3__crumb" data-test="crumb:-1" onClick={() => onCrumb(-1)}>
          {bucket}
        </button>
        {trail.map((seg, i) => (
          <span key={`${seg}-${i}`} className="s3__crumb-wrap">
            <span className="s3__crumb-sep">/</span>
            <button
              type="button"
              className={`s3__crumb${i === trail.length - 1 ? ' s3__crumb--here' : ''}`}
              data-test={`crumb:${i}`}
              onClick={() => onCrumb(i)}
            >
              {seg}
            </button>
          </span>
        ))}
        {/* No "up one level" button: every breadcrumb segment is clickable, and going up means clicking the segment before it (2026-11-22, he named this duplicate entry for removal) */}
        {/* Upload and New directory act on "the current level", so they hang on this level's head, pushed to the row's end — not parked in the global top bar */}
        <div className="s3__crumb-acts">
          <Button type="button" variant="ghost" size="icon" data-test="upload" title={t('btn.upload')} aria-label={t('btn.upload')} disabled={busy || creating} onClick={onUpload}>
            <Icon icon="lucide:upload" width="16" height="16" aria-hidden="true" />
          </Button>
          <Button type="button" variant="ghost" size="icon" data-test="new-dir" title={t('btn.newDir')} aria-label={t('btn.newDir')} disabled={creating} onClick={onNewDir}>
            <Icon icon="lucide:folder-plus" width="16" height="16" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {rows.length === 0 && !busy ? <p className="s3__empty">{t('empty.level')}</p> : null}

      {/* Only the table scrolls: the paging footer is pinned to the bottom of the column, and however far you scroll 「M on this page」 stays readable. The spinner covers the table stage, not the footer */}
      <div className="s3__stage">
        <div className="s3__scroll">
          <table className="s3__table">
            <thead>
              <tr>
                <th className="s3__idx">#</th>
                <th>{t('col.name')}</th>
                <th>{t('col.size')}</th>
                <th>{t('col.modified')}</th>
                <th className="s3__acts-h">{t('col.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr
                  key={r.key}
                  className={r.kind === 'object' && r.key === selectedKey ? 's3__row--on' : ''}
                  onClick={() => (r.kind === 'prefix' ? onEnterPrefix(r.key) : onSelect(r))}
                >
                  {/* Row numbers count per batch: each batch starts at 1 (criterion OS-057); directory rows count as a row too */}
                  <td className="s3__idx" data-test={`idx:${r.key}`}>
                    {i + 1}
                  </td>
                  <td>
                    {r.kind === 'prefix' ? (
                      <span className="s3__folder" data-test={`dir:${r.key}`}>
                        {r.label}
                      </span>
                    ) : (
                      <span className="s3__name" data-test={`row:${r.key}`}>
                        {r.label}
                      </span>
                    )}
                  </td>
                  <td className="s3__num">{r.kind === 'prefix' ? '' : formatSize(r.size)}</td>
                  <td className="s3__time">{formatTime(r.lastModified)}</td>
                  <td className="s3__acts">
                    {r.kind === 'object' ? (
                      <>
                        <RowIcon label={t('row.download')} test={`dl:${r.key}`} icon="lucide:download" onClick={() => onDownload(r)} />
                        <RowIcon label={t('row.copyLink')} test={`link:${r.key}`} icon="lucide:link" onClick={() => onCopyLink(r)} />
                        <RowIcon label={t('row.rename')} test={`ren:${r.key}`} icon="lucide:pen-line" onClick={() => onRename(r)} />
                        <RowIcon label={t('row.delete')} test={`del:${r.key}`} icon="lucide:trash-2" onClick={() => onDelete(r)} />
                      </>
                    ) : (
                      /* One button only on directory rows: what gets deleted is the zero-byte marker, not the objects inside (the confirm sentence says so) */
                      <RowIcon label={t('row.deleteDir')} test={`rmdir:${r.key}`} icon="lucide:trash-2" onClick={() => onDeleteDir(r)} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {loading ? (
          <div className="s3__loading" data-test="loading">
            {/* The accessible name arrives from the app's own words (the library owns none, CM-009): this overlay rides a listing run */}
            <Spinner label={t('busy.listingObjects')} className="s3__spinner" />
          </div>
        ) : null}
      </div>

      <div className="s3__foot">
        <p className="s3__hint">
          {prefix === '' ? t('foot.root', { bucket }) : t('foot.path', { bucket, prefix })}
        </p>
        <div className="s3__pager">
          <Button type="button" variant="ghost" size="icon" data-test="prev" title={t('btn.prev')} aria-label={t('btn.prev')} disabled={pageIndex === 0 || busy} onClick={onPrev}>
            <Icon icon="lucide:chevron-left" width="16" height="16" aria-hidden="true" />
          </Button>
          <span className="s3__page" data-test="page">
            {t('foot.pageCount', { count: rows.length })}
          </span>
          <Button type="button" variant="ghost" size="icon" data-test="next" title={t('btn.next')} aria-label={t('btn.next')} disabled={!hasNext || busy} onClick={onNext}>
            <Icon icon="lucide:chevron-right" width="16" height="16" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </section>
  )
}

/** A row-end icon button: the glyph comes from the cut lucide set, the name is spoken by title and aria-label; `test` is the handle tests click through */
function RowIcon({ label, test, icon, onClick }: { label: string; test: string; icon: string; onClick: () => void }): JSX.Element {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="s3__icon"
      data-test={test}
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    >
      <Icon icon={icon} width="15" height="15" aria-hidden="true" />
    </Button>
  )
}
