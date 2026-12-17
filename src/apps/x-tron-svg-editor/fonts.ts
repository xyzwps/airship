import { parse } from 'opentype.js'
import type { Font } from 'opentype.js'

/**
 * The font layer: parse the font file the user picked into an opentype.Font and feed it both to CSS display and to outline export.
 *
 * One difference from the single-file version only — the font source went from the browser enumerating
 * local fonts to "pick a .ttf/.otf/.ttc file through a dialog"; the low-level behaviour of splitting
 * TTC faces, trimming cmap subtables and choosing a face by postscriptName is kept word for word (that is why opentype.js cannot open certain files, not something written ad hoc).
 */

export interface ParsedFont {
  font: Font
  /** this face's own font buffer (used to register a CSS FontFace) */
  faceBuffer: ArrayBuffer
}

/** opentype 1.x keeps font names in the names table: postScriptName.en (falling back to the first language value) */
export function fontPostscriptName(font: Font): string {
  const entry = font.names?.postScriptName as Record<string, string> | undefined
  if (!entry) return ''
  return entry.en || Object.values(entry)[0] || ''
}

/** The family name (en first) and the style name: these two are what the interface reads as 「Family Style」 */
export function fontFamilyName(font: Font): string {
  const entry = font.names?.fontFamily as Record<string, string> | undefined
  return entry ? entry.en || Object.values(entry)[0] || '' : ''
}

export function fontSubfamilyName(font: Font): string {
  const entry = font.names?.fontSubfamily as Record<string, string> | undefined
  return entry ? entry.en || Object.values(entry)[0] || '' : ''
}

function readTag(view: DataView, offset: number, len: number): string {
  let s = ''
  for (let i = 0; i < len; i += 1) s += String.fromCharCode(view.getUint8(offset + i))
  return s
}

export function isTTC(buffer: ArrayBuffer): boolean {
  return readTag(new DataView(buffer), 0, 4) === 'ttcf'
}

/** TTC → one standalone sfnt buffer per face (rebuild the table directory, appending data 4-byte aligned) */
export function splitTTC(buffer: ArrayBuffer): ArrayBuffer[] {
  const view = new DataView(buffer)
  if (!isTTC(buffer)) return [buffer]
  const numFonts = view.getUint32(8)
  const out: ArrayBuffer[] = []
  for (let f = 0; f < numFonts; f += 1) {
    const fontOffset = view.getUint32(12 + f * 4)
    const numTables = view.getUint16(fontOffset + 4)
    interface Table {
      tag: ArrayBuffer
      checksum: number
      data: ArrayBuffer
      at: number
    }
    const tables: Table[] = []
    let dataStart = 12 + numTables * 16
    for (let t = 0; t < numTables; t += 1) {
      const rec = fontOffset + 12 + t * 16
      const dataOff = view.getUint32(rec + 8)
      const dataLen = view.getUint32(rec + 12)
      tables.push({
        tag: buffer.slice(rec, rec + 4),
        checksum: view.getUint32(rec + 4),
        data: buffer.slice(dataOff, dataOff + dataLen),
        at: dataStart
      })
      dataStart += dataLen + ((4 - (dataLen % 4)) % 4)
    }
    const face = new ArrayBuffer(dataStart)
    const faceView = new DataView(face)
    new Uint8Array(face).set(new Uint8Array(buffer, fontOffset, 12), 0)
    faceView.setUint16(4, numTables)
    tables.forEach((tab, i) => {
      const rec = 12 + i * 16
      new Uint8Array(face).set(new Uint8Array(tab.tag), rec)
      faceView.setUint32(rec + 4, tab.checksum)
      faceView.setUint32(rec + 8, tab.at)
      faceView.setUint32(rec + 12, tab.data.byteLength)
      new Uint8Array(face).set(new Uint8Array(tab.data), tab.at)
    })
    out.push(face)
  }
  return out
}

/** Some fonts carry a cmap subtable only Microsoft recognises; keep only format 4/12/14 (or the old-style 0,0) and re-lay the survivors into the table directory */
export function pruneCmap(buffer: ArrayBuffer): ArrayBuffer {
  const view = new DataView(buffer)
  if (isTTC(buffer)) return buffer
  const numTables = view.getUint16(4)
  let cmapAt = -1
  for (let i = 0; i < numTables; i += 1) {
    const rec = 12 + i * 16
    if (readTag(view, rec, 4) === 'cmap') {
      cmapAt = view.getUint32(rec + 8)
      break
    }
  }
  if (cmapAt < 0) return buffer
  const numSub = view.getUint16(cmapAt + 2)
  const good: Array<{ platformId: number; encodingId: number; offset: number }> = []
  for (let i = 0; i < numSub; i += 1) {
    const rec = cmapAt + 4 + i * 8
    const pid = view.getUint16(rec)
    const eid = view.getUint16(rec + 2)
    const off = view.getUint32(rec + 4)
    const format = view.getUint16(cmapAt + off)
    const keepable = format === 4 || format === 12 || format === 14 || (format === 0 && pid === 1 && eid === 0)
    if (keepable) good.push({ platformId: pid, encodingId: eid, offset: off })
  }
  if (good.length === 0 || good.length === numSub) return buffer
  good.forEach((entry, i) => {
    const rec = cmapAt + 4 + i * 8
    view.setUint16(rec, entry.platformId)
    view.setUint16(rec + 2, entry.encodingId)
    view.setUint32(rec + 4, entry.offset)
  })
  view.setUint16(cmapAt + 2, good.length)
  return buffer
}

/** buffer → the list of faces that can be parsed */
export function fontFaces(buffer: ArrayBuffer): ArrayBuffer[] {
  return splitTTC(buffer).map(pruneCmap)
}

/**
 * Parse one font buffer, preferring the face whose postscriptName matches;
 * when no face at all parses → throw "Unparseable font file" (same wording as the single-file version; the caller turns it into the interface toast).
 */
export function parseFontBuffer(buffer: ArrayBuffer, postscriptName = ''): ParsedFont {
  let fallback: ParsedFont | null = null
  for (const face of fontFaces(buffer)) {
    let font: Font | null = null
    try {
      font = parse(face)
    } catch {
      continue
    }
    if (!font) continue
    if (postscriptName && fontPostscriptName(font) === postscriptName) return { font, faceBuffer: face }
    if (!fallback) fallback = { font, faceBuffer: face }
  }
  if (!fallback) throw new Error('Unparseable font file')
  return fallback
}

/** The CSS family name: the albedo- prefix plus the washed postscriptName (the very same one used to register the FontFace) */
export function cssFamilyFor(postscriptName: string): string {
  return `albedo-${String(postscriptName).replace(/[^A-Za-z0-9_-]/g, '')}`
}

/** Register the parsed face as a renderable CSS font; on failure fall back to local('…') */
export async function registerCssFont(cssFamily: string, faceBuffer: ArrayBuffer, familyName: string): Promise<void> {
  const localSafe = String(familyName).replace(/["'\\]/g, '')
  try {
    const FontFaceCtor = (globalThis as { FontFace?: typeof FontFace }).FontFace
    const fontFace = FontFaceCtor ? new FontFaceCtor(cssFamily, faceBuffer) : null
    if (!fontFace) throw new Error('FontFace is unavailable')
    await fontFace.load()
    ;(document as Document & { fonts: FontFaceSet }).fonts.add(fontFace)
  } catch {
    const style = document.createElement('style')
    style.textContent = `@font-face { font-family: "${cssFamily}"; src: local('${localSafe}'); }`
    document.head.appendChild(style)
  }
}

/** The font's display name: "Family Style" (joined only when both family and style exist, same as the single-file version's rt) */
export function fontDisplayName(entry: { family: string; style: string }): string {
  return [entry.family, entry.style].filter(Boolean).join(' ')
}

/** Font list ordering: family then style (a localeCompare chain, same as the single-file version's Vr) */

export function compareFonts(
  a: { family: string; style: string },
  b: { family: string; style: string }
): number {
  return (
    String(a.family || '').localeCompare(String(b.family || '')) ||
    String(a.style || '').localeCompare(String(b.style || ''))
  )
}
