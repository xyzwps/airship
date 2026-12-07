import { useMemo, useState, type JSX } from 'react'
import {
  LANG_LABEL,
  LANG_MODE_LABEL,
  LANG_MODES,
  THEME_LABEL,
  THEME_ORDER,
  useDict,
  useLang,
  useTheme,
  type Lang,
  type LangMode,
  type ThemeMode
} from '@airship/sdk'
import type { AppApi } from '@airship/contract'
import { Button, Input, SelectField, SettingsGroup, SettingsItem, SettingsMeta, Textarea } from '@airship/components'
import { buildIco, describeIco, frameSizesPhrase, ICON_FRAME_SIZES } from './ico.ts'
import { readSvg, writeIcon } from './fileBridge.ts'
import { svgToFrames } from './rasterize.ts'
import { looksLikeSvg, svgBox } from './svgFit.ts'
import { speak, STR } from './lang.ts'
// vite bakes this string at build time; it is the app version's single source (IC-028)
import { version as appVersion } from './package.json'
import './airship-icon.css'

/**
 * Icon Helper: one SVG in, `icon.png` and `icon.ico` out (standard: docs/apps/icons.md).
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

/** The preview row: 15 is the real size of the title-bar mark, the rest are the ico frames */
const PREVIEW_SIZES = [15, 16, 32, 64, 128, 256]
const PNG_MIN = 8
const PNG_MAX = 1024

/** The pasted source is labeled by the dictionary, so the language can change after the paste */
const PASTED = '__pasted__'

type Msg = { key: string; vars?: Record<string, unknown> } | { raw: string }

/** This app draws its own language switcher; the words are the SDK's shared vocabulary (LA-002) */
function LangSwitch() {
  const { mode, lang, setMode } = useLang()
  return (
    <SelectField
      label={LANG_LABEL[lang]}
      value={mode}
      onChange={(next) => setMode(next as LangMode)}
      options={LANG_MODES.map((m) => ({ value: m, label: LANG_MODE_LABEL[lang][m] }))}
    />
  )
}

/** Theme picker: the three mode names are the SDK's shared vocabulary, in the tier of the language on screen */
function ThemeSwitch({ lang, label }: { lang: Lang; label: string }) {
  const { mode, setMode } = useTheme()
  return (
    <SelectField
      label={label}
      value={mode}
      onChange={(next) => setMode(next as ThemeMode)}
      options={THEME_ORDER.map((m) => ({ value: m, label: THEME_LABEL[lang][m] }))}
    />
  )
}

export default function AirshipIconApp({ api }: { api: AppApi }): JSX.Element {
  const { resolved } = useTheme()
  const { lang, t } = useDict(STR)
  const [svg, setSvg] = useState('')
  const [source, setSource] = useState('')
  const [pngSize, setPngSize] = useState('256')
  const [note, setNote] = useState<Msg>({ key: 'note.initial' })
  const [error, setError] = useState<Msg | null>(null)
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<'main' | 'settings'>('main')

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

  function pngEdge(): number | null {
    const n = Math.round(Number(pngSize))
    return Number.isFinite(n) && n >= PNG_MIN && n <= PNG_MAX ? n : null
  }

  /** Render → ask for a target → hand the bytes to our own backend to write */
  async function emit(kind: 'png' | 'ico'): Promise<void> {
    if (!usable) {
      setError({ key: svg.trim() ? 'err.notSvg' : 'err.noSource' })
      return
    }
    const edge = pngEdge()
    if (edge === null) {
      setError({ key: 'err.range', vars: { min: PNG_MIN, max: PNG_MAX } })
      return
    }
    setBusy(true)
    setError(null)
    try {
      const bytes =
        kind === 'png'
          ? (await svgToFrames(svg, [edge]))[0]!.png
          : buildIco(await svgToFrames(svg, [...ICON_FRAME_SIZES]))
      const target = await api.dialog.saveFile({
        title: kind === 'png' ? t('dlg.savePng') : t('dlg.saveIco'),
        defaultPath: kind === 'png' ? 'icon.png' : 'icon.ico',
        filters: [{ name: kind === 'png' ? 'PNG' : 'ICO', extensions: [kind] }]
      })
      if (!target) {
        setError({ key: 'err.noTarget' })
        return
      }
      await writeIcon(api, target, bytes)
      const kb = (bytes.length / 1024).toFixed(1)
      setNote(
        kind === 'png'
          ? { key: 'note.pngWritten', vars: { path: target, edge, kb } }
          : { key: 'note.icoWritten', vars: { path: target, frames: frameSizesPhrase(describeIco(bytes)), kb } }
      )
      setError(null)
    } catch (e) {
      setError({ raw: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  if (view === 'settings') {
    return (
      <div className="airship-icon">
        <div className="head">
          <h2>Icon Helper</h2>
          <Button type="button" variant="outline" size="sm" aria-label={t('btn.back')} onClick={() => setView('main')}>
            {t('btn.back')}
          </Button>
        </div>
        <SettingsGroup>
          <SettingsItem title={LANG_LABEL[lang]} description={t('set.languageHint')}>
            <LangSwitch />
          </SettingsItem>
          <SettingsItem title={t('set.theme')} description={t('set.themeHint')}>
            <ThemeSwitch lang={lang} label={t('set.theme')} />
          </SettingsItem>
          <SettingsMeta>{t('set.version', { version: appVersion })}</SettingsMeta>
        </SettingsGroup>
      </div>
    )
  }

  return (
    <div className="airship-icon">
      <div className="head">
        <h2>Icon Helper</h2>
        <Button type="button" variant="outline" size="sm" aria-label={t('btn.settings')} onClick={() => setView('settings')}>
          {t('btn.settings')}
        </Button>
      </div>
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
          PREVIEW_SIZES.map((size) => (
            <span className="preview-cell" key={size}>
              <img src={previewUrl} width={size} height={size} alt={t('preview.alt', { size })} />
              <em>{size}px</em>
            </span>
          ))}
        {!box && <span className="preview-empty">{t('preview.empty')}</span>}
      </div>

      <div className="row out">
        <label className="edge">
          <span>{t('png.edge')}</span>
          <Input
            className="w-[78px]"
            type="number"
            aria-label={t('png.edge')}
            min={PNG_MIN}
            max={PNG_MAX}
            step={1}
            value={pngSize}
            onChange={(e) => setPngSize(e.target.value)}
          />
          <em>{t('png.unit', { min: PNG_MIN, max: PNG_MAX })}</em>
        </label>
        <Button type="button" variant="outline" disabled={!usable || busy} onClick={() => void emit('png')}>
          {t('btn.png')}
        </Button>
        <Button type="button" variant="outline" disabled={!usable || busy} onClick={() => void emit('ico')}>
          {t('btn.ico', { n: ICON_FRAME_SIZES.length })}
        </Button>
      </div>
      {busy && <p className="note">{t('busy.rendering')}</p>}
    </div>
  )
}
