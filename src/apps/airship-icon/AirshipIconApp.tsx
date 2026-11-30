import { useMemo, useState, type JSX } from 'react'
import { useTheme } from '@airship/sdk'
import type { AppApi } from '@airship/contract'
import { buildIco, describeIco, frameSizesPhrase, ICON_FRAME_SIZES } from './ico.ts'
import { readSvg, writeIcon } from './fileBridge.ts'
import { svgToFrames } from './rasterize.ts'
import { looksLikeSvg, svgBox } from './svgFit.ts'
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
 */

/** The preview row: 15 is the real size of the title-bar mark, the rest are the ico frames */
const PREVIEW_SIZES = [15, 16, 32, 64, 128, 256]
const PNG_MIN = 8
const PNG_MAX = 1024

const NOT_SVG = "That's not an SVG: there's no <svg> root tag."
const NO_SOURCE = 'Give me an SVG first.'
const NO_PICK = 'No file was picked; nothing changed.'
const READ_FAILED = "That SVG couldn't be read (it's off disk now, or it's a directory)."
const NO_TARGET = 'No save target picked; the file was not written.'
const DROP_UNREADABLE =
  'The dropped file gave no bytes (the File object in this window is only a label). Use "Pick an SVG file" instead, or paste the source into the box below.'
const RANGE_MESSAGE = `PNG side length must be between ${PNG_MIN} and ${PNG_MAX} px.`

export default function AirshipIconApp({ api }: { api: AppApi }): JSX.Element {
  const { resolved } = useTheme()
  const [svg, setSvg] = useState('')
  const [source, setSource] = useState('')
  const [pngSize, setPngSize] = useState('256')
  const [note, setNote] = useState('Drop a .svg in, press "Pick an SVG file", or paste the source into the box below.')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const usable = looksLikeSvg(svg)
  const box = useMemo(() => (usable ? svgBox(svg) : null), [svg, usable])
  const previewUrl = useMemo(() => (usable ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : ''), [svg, usable])

  function accept(text: string, label: string): void {
    if (!text.trim()) {
      setError(NO_SOURCE)
      return
    }
    if (!looksLikeSvg(text)) {
      setError(NOT_SVG)
      return
    }
    const b = svgBox(text)
    setSvg(text)
    setSource(label)
    setError('')
    setNote(
      b.from === 'fallback'
        ? `This SVG has no viewBox and no numeric width/height; output as a 100 × 100 square. Source: ${label}`
        : `Original ratio ${b.width} : ${b.height} (from ${b.from === 'viewBox' ? 'viewBox' : "the root tag's width/height"}). Source: ${label}`
    )
  }

  async function pickFile(): Promise<void> {
    const picked = await api.dialog.openFiles({ title: 'Pick an SVG file', filters: [{ name: 'SVG', extensions: ['svg'] }] })
    const path = picked?.[0]
    if (!path) {
      setError(NO_PICK)
      return
    }
    const text = await readSvg(api, path)
    if (text === null) {
      setError(READ_FAILED)
      return
    }
    accept(text, path.split(/[\\/]/).pop() ?? path)
  }

  async function readDropped(file: File): Promise<void> {
    const text = await file.text()
    if (!text.trim()) {
      setError(DROP_UNREADABLE)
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
      setError(svg.trim() ? NOT_SVG : NO_SOURCE)
      return
    }
    const edge = pngEdge()
    if (edge === null) {
      setError(RANGE_MESSAGE)
      return
    }
    setBusy(true)
    setError('')
    try {
      const bytes =
        kind === 'png'
          ? (await svgToFrames(svg, [edge]))[0]!.png
          : buildIco(await svgToFrames(svg, [...ICON_FRAME_SIZES]))
      const target = await api.dialog.saveFile({
        title: kind === 'png' ? 'Where to save icon.png' : 'Where to save icon.ico',
        defaultPath: kind === 'png' ? 'icon.png' : 'icon.ico',
        filters: [{ name: kind === 'png' ? 'PNG' : 'ICO', extensions: [kind] }]
      })
      if (!target) {
        setError(NO_TARGET)
        return
      }
      await writeIcon(api, target, bytes)
      const kb = (bytes.length / 1024).toFixed(1)
      setNote(
        kind === 'png'
          ? `icon.png written to ${target} (${edge} × ${edge}, ${kb} KB).`
          : `icon.ico written to ${target} (${frameSizesPhrase(describeIco(bytes))}, 32-bit PNG per frame, ${kb} KB).`
      )
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="airship-icon">
      <h2>Icon Helper</h2>
      <p className="hint">
        Give one SVG, get both files: `icon.png` (the source for the 15 × 15 mark in the title bar) and `icon.ico`
        (the 7 shell frames). Standard and sizes: docs/apps/icons.md; currently in {resolved === 'dark' ? 'dark' : 'light'} mode.
      </p>

      <div className="row">
        <button type="button" onClick={() => void pickFile()}>
          Pick an SVG file
        </button>
        <span className="src">Source: {source || 'none yet'}</span>
      </div>

      <textarea
        className="svg-src"
        aria-label="SVG source"
        value={svg}
        rows={8}
        spellCheck={false}
        placeholder="<svg …> paste here, or pick a file with the button above"
        onChange={(e) => accept(e.target.value, 'pasted')}
        onDrop={(e) => {
          e.preventDefault()
          const file = e.dataTransfer.files[0]
          if (file) void readDropped(file)
        }}
        onDragOver={(e) => e.preventDefault()}
      />

      <p className="note">{note}</p>
      <p className="error" aria-live="polite">
        {error}
      </p>

      <div className="preview" aria-label="Preview">
        {box &&
          PREVIEW_SIZES.map((size) => (
            <span className="preview-cell" key={size}>
              <img src={previewUrl} width={size} height={size} alt={`preview ${size} px`} />
              <em>{size}px</em>
            </span>
          ))}
        {!box && <span className="preview-empty">Nothing to preview yet</span>}
      </div>

      <div className="row out">
        <label className="edge">
          <span>PNG side</span>
          <input
            type="number"
            aria-label="PNG side"
            min={PNG_MIN}
            max={PNG_MAX}
            step={1}
            value={pngSize}
            onChange={(e) => setPngSize(e.target.value)}
          />
          <em>px ({PNG_MIN} – {PNG_MAX})</em>
        </label>
        <button type="button" disabled={!usable || busy} onClick={() => void emit('png')}>
          Make icon.png
        </button>
        <button type="button" disabled={!usable || busy} onClick={() => void emit('ico')}>
          Make icon.ico ({ICON_FRAME_SIZES.length} frames)
        </button>
      </div>
      {busy && <p className="note">Rendering…</p>}
    </div>
  )
}
