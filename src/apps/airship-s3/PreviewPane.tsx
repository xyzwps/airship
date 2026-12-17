import { useEffect, useState, type JSX } from 'react'
import type { AppApi } from '@airship/app-kit'
import { useDict } from '@airship/app-kit'
import { Button } from '@airship/components'
import { Icon } from '@iconify/react'
import { STR, speak, type Msg } from './lang.ts'
import { formatSize, formatTime } from './display.ts'
import type { ObjectMeta, ObjectRow } from './backendStore.ts'
import type { Source } from './connection.ts'
import { PREVIEW_MAX, makePreview, tooBigReason, type Preview } from './preview.ts'
import './icons.ts'

/**
 * The right column: details and preview of the selected object.
 *
 * The preview exists to "check at a glance whether this is the file", not as a fixed
 * pane of a file manager: nothing selected, nothing occupies the space; only on selection
 * does it fetch bytes (each fetch is one more call handed to the backend). Details and
 * bytes are two calls — the over-the-ceiling case asks only for details and never pulls
 * those tens of megabytes (criterion OS-019).
 */
export function PreviewPane({
  api,
  conn,
  bucket,
  row,
  onClose
}: {
  api: AppApi
  conn: Source | null
  bucket: string
  row: ObjectRow | null
  onClose: () => void
}): JSX.Element | null {
  const { lang, t } = useDict(STR)
  const [meta, setMeta] = useState<ObjectMeta | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [status, setStatus] = useState<Msg | null>(null)

  /** A held sentence rendered now: dictionary slot through the table, a backend sentence verbatim (its wording is the backend's, not ours) */
  function say(m: Msg): string {
    return 'key' in m ? t(m.key, m.vars) : speak(lang, m.raw)
  }

  useEffect(() => {
    if (!row || !conn) {
      setMeta(null)
      setPreview(null)
      setStatus(null)
      return
    }
    let cancelled = false
    let objectUrl = ''
    setStatus({ key: 'pv.fetching' })
    void (async () => {
      try {
        const m = await api.backend.invoke<ObjectMeta>('head', { conn, bucket, key: row.key })
        if (cancelled) return
        setMeta(m)
        setStatus(null)
        // The size is already in the details: past the ceiling, skip those bytes entirely and say this one gets no preview
        if (m.size > PREVIEW_MAX) {
          setPreview({ kind: 'none', reason: tooBigReason(m.size) })
          return
        }
        const bytes = await api.backend.invoke<Uint8Array>('getBytes', { conn, bucket, key: row.key })
        if (cancelled) return
        const p = makePreview(row.key, m.contentType, bytes)
        if (p.kind === 'image') objectUrl = p.url
        setPreview(p)
      } catch (e) {
        // What the backend throws back is already the sentence to read — straight to the screen
        if (!cancelled) setStatus({ raw: e instanceof Error ? e.message : String(e) })
      }
    })()
    return () => {
      cancelled = true
      if (objectUrl !== '') URL.revokeObjectURL(objectUrl)
    }
  }, [api, conn, bucket, row])

  if (!row) return null

  return (
    <aside className="s3__pane">
      <div className="s3__pane-head">
        <span className="s3__pane-title">{row.label}</span>
        <Button type="button" variant="ghost" size="icon" title={t('btn.close')} aria-label={t('btn.close')} onClick={onClose}>
          <Icon icon="lucide:x" width="16" height="16" aria-hidden="true" />
        </Button>
      </div>
      <dl className="s3__meta">
        <dt>{t('meta.key')}</dt>
        <dd className="s3__key">{row.key}</dd>
        <dt>{t('meta.size')}</dt>
        <dd>{formatSize(meta?.size ?? row.size)}</dd>
        <dt>{t('meta.type')}</dt>
        <dd>{meta?.contentType === '' || meta === null ? t('meta.noType') : meta.contentType}</dd>
        <dt>{t('meta.modified')}</dt>
        <dd>{formatTime(meta?.lastModified ?? row.lastModified)}</dd>
      </dl>
      {status !== null ? <p className="s3__status">{say(status)}</p> : null}
      {preview?.kind === 'image' ? <img className="s3__preview-img" src={preview.url} alt={row.label} /> : null}
      {preview?.kind === 'text' ? <pre className="s3__preview-text">{preview.text}</pre> : null}
      {preview?.kind === 'none' ? <p className="s3__status">{preview.reason}</p> : null}
    </aside>
  )
}
