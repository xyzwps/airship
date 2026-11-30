import { useState, type JSX } from 'react'
import { useDict } from '@airship/sdk'
import { Icon } from '@iconify/react'
import { STR } from './lang.ts'
import { DEFAULT_ENDPOINT, DEFAULT_REGION, type Source, type SourceInput } from './connection.ts'
import './icons.ts'

/**
 * The connection card: five fields for one source.
 *
 * Label left, input on the same row; all five rows share one grid — the label column
 * hugs its content, the input column swallows the rest. No fixed widths (how much a
 * three-character label versus "Access Key" deserves was never code's call).
 * The error strip and the button row stay outside that grid: they run across the whole
 * card, and mixing them in would stretch the label column and squeeze an input to one
 * character wide.
 *
 * Add and edit share one card: with `current` it edits that source (the name may change);
 * without it, it adds. The card title says which one (「Add source」/「Edit source」,
 * criterion OS-062 in the book). Three buttons at the bottom: delete far left, cancel and
 * save far right (cancel before save). Duplicate names are judged by the app layer (only
 * it knows who is already in the list); the card only minds these five fields.
 */
export function ConnectionCard({
  current,
  error,
  busy,
  onCancel,
  onRemove,
  onSubmit
}: {
  current: Source | null
  error: string
  busy: boolean
  onCancel?: () => void
  /** Only present when editing an existing source: it is deleted from this card — whichever one you edit is the one removed */
  onRemove?: () => void
  onSubmit: (input: SourceInput) => void
}): JSX.Element {
  const { t } = useDict(STR)
  const [name, setName] = useState(current?.name ?? '')
  const [endpoint, setEndpoint] = useState(current?.endpoint ?? DEFAULT_ENDPOINT)
  const [region, setRegion] = useState(current?.region ?? DEFAULT_REGION)
  const [accessKeyId, setAccessKeyId] = useState(current?.accessKeyId ?? '')
  const [secretAccessKey, setSecretAccessKey] = useState(current?.secretAccessKey ?? '')

  const submit = (): void => onSubmit({ name, endpoint, region, accessKeyId, secretAccessKey })

  return (
    <div className="s3__card">
      <p className="s3__card-title">{current ? t('card.edit') : t('src.add')}</p>
      <div className="s3__fields">
        <div className="s3__field">
          <label htmlFor="s3-name">{t('field.name')}</label>
          <input
            className="input"
            id="s3-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="Home RustFS"
          />
        </div>
        <div className="s3__field">
          <label htmlFor="s3-endpoint">{t('field.endpoint')}</label>
          <input
            className="input"
            id="s3-endpoint"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="http://localhost:9000"
          />
        </div>
        <div className="s3__field">
          <label htmlFor="s3-region">{t('field.region')}</label>
          <input
            className="input"
            id="s3-region"
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="us-east-1"
          />
        </div>
        <div className="s3__field">
          <label htmlFor="s3-ak">{t('field.ak')}</label>
          <input
            className="input"
            id="s3-ak"
            value={accessKeyId}
            onChange={(e) => setAccessKeyId(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
        </div>
        <div className="s3__field">
          <label htmlFor="s3-sk">{t('field.sk')}</label>
          <input
            className="input"
            id="s3-sk"
            type="password"
            value={secretAccessKey}
            onChange={(e) => setSecretAccessKey(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
        </div>
      </div>
      {error !== '' ? <p className="s3__error">{error}</p> : null}
      <div className="s3__card-foot">
        {onRemove ? (
          <button type="button" className="icon-btn icon-btn--danger s3__card-del" data-test="source-remove" title={t('btn.removeSource')} aria-label={t('btn.removeSource')} onClick={onRemove}>
            <Icon icon="lucide:trash-2" width="16" height="16" aria-hidden="true" />
          </button>
        ) : null}
        {onCancel ? (
          <button type="button" className="icon-btn" title={t('btn.cancel')} aria-label={t('btn.cancel')} onClick={onCancel}>
            <Icon icon="lucide:x" width="16" height="16" aria-hidden="true" />
          </button>
        ) : null}
        <button type="button" className="icon-btn s3__ibtn--go" title={current ? t('btn.save') : t('btn.connect')} aria-label={current ? t('btn.save') : t('btn.connect')} disabled={busy} onClick={submit}>
          <Icon icon="lucide:check" width="16" height="16" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
