import { useDict, useTheme } from '@airship/app-kit'
import { AppShell } from '@airship/app-kit/shell'
import { useMemo, useState, type JSX } from 'react'
import type { AppApi } from '@airship/app-kit'
import { Button, Textarea } from '@airship/components'
import { buildIco, describeIco, frameSizesPhrase, ICON_FRAME_SIZES } from './ico.ts'
import { buildIcns, ICNS_ENTRIES, ICNS_FRAME_SIZES } from './icns.ts'
import { readSvg, writeIcon } from './fileBridge.ts'
import { svgToFrames } from './rasterize.ts'
import { looksLikeSvg, svgBox } from './svgFit.ts'
import { speak, STR } from './lang.ts'
import './airship-icon.css'

/**
 * Icon Helper: one SVG in, standard Electron icons out — `icon.ico` (Windows), `icon.icns`
 * (macOS) and a 512 px `icon.png` (Linux / general).
 *
 * The three constraints hold: import only sdk and contract (AP-013), touch the system only via
 * `api.`, and use the host's color variables throughout.
 *
 * Of the three input routes, "Pick an SVG file" yields only a path — reading the bytes is the
 * bundled backend's (Node side) job; whether the dropped File object can be read directly is
 * Electron behavior on this machine, unverifiable in the cases — when it can't be read, the error
 * names the fallback route to "Pick an SVG file" instead of silently doing nothing.
 *
 * UI wording goes through lang.ts and the SDK's language machinery, so switching the language
 * re-paints every sentence on screen — including messages held in state: those are stored as
 * {key, vars} (dictionary) or {raw} (a pure module's thrown sentence), never as finished text.
 */

/** The Linux / general Electron icon best practice: one 512 × 512 PNG */
const PNG_SIZE = 512

/** The pasted source is labeled by the dictionary, so the language can change after the paste */
const PASTED = '__pasted__'

type Msg = { key: string; vars?: Record<string, unknown> } | { raw: string }

export default function AirshipIconApp({ api }: { api: AppApi }): JSX.Element {
  const { resolved } = useTheme()
  const { lang, t } = useDict(STR)
  const [svg, setSvg] = useState('')
  const [source, setSource] = useState('')
  const [note, setNote] = useState<Msg>({ key: 'note.initial' })
  const [error, setError] = useState<Msg | null>(null)
  const [busy, setBusy] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const usable = looksLikeSvg(svg)
  const box = useMemo(() => (usable ? svgBox(svg) : null), [svg, usable])
  const previewUrl = useMemo(() => (usable ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : ''), [svg, usable])

  function say(m: Msg): string {
    return 'key' in m ? t(m.key, m.vars) : speak(lang, m.raw)
  }

  /** What the source line and the status note call this input */
  function sourceName(): string {
    return source === PASTED ? t('src.pasted') : source
  }

  function accept(text: string, label: string): void {
    if (!text.trim()) {
      setError({ key: 'err.noSource' })
      return
    }
    if (!looksLikeSvg(text)) {
      setError({ key: 'err.notSvg' })
      return
    }
    const b = svgBox(text)
    setSvg(text)
    setSource(label)
    setError(null)
    setNote(
      b.from === 'fallback'
        ? { key: 'note.fallback', vars: { label } }
        : { key: 'note.ratio', vars: { w: b.width, h: b.height, src: b.from === 'viewBox' ? t('from.viewBox') : t('from.attrs'), label } }
    )
  }

  async function pickFile(): Promise<void> {
    const picked = await api.dialog.openFiles({ title: t('dlg.pickTitle'), filters: [{ name: 'SVG', extensions: ['svg'] }] })
    const path = picked?.[0]
    if (!path) {
      setError({ key: 'err.noPick' })
      return
    }
    const text = await readSvg(api, path)
    if (text === null) {
      setError({ key: 'err.readFailed' })
      return
    }
    accept(text, path.split(/[\\/]/).pop() ?? path)
  }

  async function readDropped(file: File): Promise<void> {
    const text = await file.text()
    if (!text.trim()) {
      setError({ key: 'err.dropUnreadable' })
      return
    }
    accept(text, file.name)
  }

  /** Render → ask for a target → hand the bytes to our own backend to write */
  async function emit(kind: 'png' | 'ico' | 'icns'): Promise<void> {
    if (!usable) {
      setError({ key: svg.trim() ? 'err.notSvg' : 'err.noSource' })
      return
    }
    setBusy(true)
    setError(null)
    try {
      const bytes =
        kind === 'png'
          ? (await svgToFrames(svg, [PNG_SIZE]))[0]!.png
          : kind === 'ico'
            ? buildIco(await svgToFrames(svg, [...ICON_FRAME_SIZES]))
            : buildIcns(await svgToFrames(svg, [...ICNS_FRAME_SIZES]))
      const save =
        kind === 'png'
          ? { title: t('dlg.savePng'), defaultPath: 'icon.png', name: 'PNG', extensions: ['png'] }
          : kind === 'ico'
            ? { title: t('dlg.saveIco'), defaultPath: 'icon.ico', name: 'ICO', extensions: ['ico'] }
            : { title: t('dlg.saveIcns'), defaultPath: 'icon.icns', name: 'ICNS', extensions: ['icns'] }
      const target = await api.dialog.saveFile({
        title: save.title,
        defaultPath: save.defaultPath,
        filters: [{ name: save.name, extensions: save.extensions }]
      })
      if (!target) {
        setError({ key: 'err.noTarget' })
        return
      }
      await writeIcon(api, target, bytes)
      const kb = (bytes.length / 1024).toFixed(1)
      setNote(
        kind === 'png'
          ? { key: 'note.pngWritten', vars: { path: target, edge: PNG_SIZE, kb } }
          : kind === 'ico'
            ? { key: 'note.icoWritten', vars: { path: target, frames: frameSizesPhrase(describeIco(bytes)), kb } }
            : { key: 'note.icnsWritten', vars: { path: target, entries: ICNS_ENTRIES.length, kb } }
      )
      setError(null)
    } catch (e) {
      setError({ raw: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <AppShell settingsOpen={settingsOpen} onSettingsOpenChange={setSettingsOpen}>
    <div className="airship-icon">
      <h2>Icon Helper</h2>
      <p className="hint">{t('hint.body', { mode: resolved === 'dark' ? t('mode.dark') : t('mode.light') })}</p>

      <div className="row">
        <Button type="button" variant="outline" onClick={() => void pickFile()}>
          {t('btn.pick')}
        </Button>
        <span className="src">{t('src.line', { name: source ? sourceName() : t('src.none') })}</span>
      </div>

      <Textarea
        className="svg-src"
        aria-label={t('svg.aria')}
        value={svg}
        rows={8}
        spellCheck={false}
        placeholder={t('svg.placeholder')}
        onChange={(e) => accept(e.target.value, PASTED)}
        onDrop={(e) => {
          e.preventDefault()
          const file = e.dataTransfer.files[0]
          if (file) void readDropped(file)
        }}
        onDragOver={(e) => e.preventDefault()}
      />
      <p className="note">{say(note)}</p>
      <p className="error" aria-live="polite">
        {error ? say(error) : ''}
      </p>

      <div className="preview" aria-label={t('preview.aria')}>
        {box &&
          ICON_FRAME_SIZES.map((size) => (
            <span className="preview-cell" key={size}>
              <img src={previewUrl} width={size} height={size} alt={t('preview.alt', { size })} />
              <em>{size}px</em>
            </span>
          ))}
        {!box && <span className="preview-empty">{t('preview.empty')}</span>}
      </div>

      <div className="row out">
        <Button type="button" variant="outline" disabled={!usable || busy} onClick={() => void emit('png')}>
          {t('btn.png', { edge: PNG_SIZE })}
        </Button>
        <Button type="button" variant="outline" disabled={!usable || busy} onClick={() => void emit('ico')}>
          {t('btn.ico', { n: ICON_FRAME_SIZES.length })}
        </Button>
        <Button type="button" variant="outline" disabled={!usable || busy} onClick={() => void emit('icns')}>
          {t('btn.icns', { n: ICNS_ENTRIES.length })}
        </Button>
      </div>
      {busy && <p className="note">{t('busy.rendering')}</p>}
    </div>
    </AppShell>
  )
}
