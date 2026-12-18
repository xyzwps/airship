import type { Doc, PathCommand, Shape } from './model.ts'
import { normalizeDoc } from './model.ts'
import { commandsToPath, fontPathCommands, fmt, textBaselineY, type TextFontLike } from './geom.ts'
import { identity, isIdentityMatrix, multiply, parseTransformAttr, type Matrix } from './matrix.ts'
import { findByAlbedoKey } from './svgImport.ts'

/**
 * The two SVG export paths:
 *   exportPatched —— a document that kept an "original source" from import: patches are applied
 *     in place on a clone of the source DOM, so an **untouched element keeps even its attribute
 *     order** (the original node is reused); changed ones are swapped for nodes rebuilt from the model,
 *     and the visual position is preserved through the inverse of the ancestor matrix;
 *   exportFromModel —— with no source (canvas written by hand, or the source lost) the whole thing is redrawn: two-space indent, 2 decimals.
 *
 * The two paths use different numeric precision (6 decimals patched, 2 redrawn). That is the
 * original behaviour, not a slip.
 * Neither the underlay nor the canvas background colour is exported — the interface copy promised the user that.
 */

export const SVG_NS = 'http://www.w3.org/2000/svg'

export function escapeXml(v: unknown): string {
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** fontFamily(postscriptName) → the loaded opentype font, or null */
export type FontsOf = (postscriptName: string) => { font: TextFontLike & Parameters<typeof fontPathCommands>[0] } | null

/* ---------------- whole redraw: string serialization (2 decimals) ---------------- */

/** One shape → one line with two-space indent (or a pair of lines); empty string = this shape is not exported */
export function serializeShapeToText(shape: Shape, fontsOf: FontsOf): string {
  const style: string[] = []
  const fill = shape.type === 'line' ? 'none' : shape.fill
  style.push(`fill="${escapeXml(fill)}"`)
  style.push(`stroke="${escapeXml(shape.stroke)}"`)
  if (shape.strokeWidth) style.push(`stroke-width="${fmt(shape.strokeWidth)}"`)
  style.push('stroke-linecap="round"')
  style.push('stroke-linejoin="round"')
  if (shape.opacity !== 1) style.push(`opacity="${fmt(shape.opacity)}"`)

  switch (shape.type) {
    case 'rect':
      return `  <rect x="${fmt(shape.x)}" y="${fmt(shape.y)}" width="${fmt(shape.w)}" height="${fmt(shape.h)}" rx="${fmt(
        Math.min(Math.max(shape.rx, 0), Math.min(shape.w, shape.h) / 2)
      )}" ${style.join(' ')}/>`
    case 'ellipse':
      return `  <ellipse cx="${fmt(shape.cx)}" cy="${fmt(shape.cy)}" rx="${fmt(shape.rx)}" ry="${fmt(shape.ry)}" ${style.join(' ')}/>`
    case 'circle':
      return `  <circle cx="${fmt(shape.cx)}" cy="${fmt(shape.cy)}" r="${fmt(shape.r)}" ${style.join(' ')}/>`
    case 'polygon':
      return `  <polygon points="${escapeXml(
        shape.points.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(' ')
      )}" ${style.join(' ')}/>`
    case 'line':
      return `  <line x1="${fmt(shape.x1)}" y1="${fmt(shape.y1)}" x2="${fmt(shape.x2)}" y2="${fmt(shape.y2)}" ${style.join(' ')}/>`
    case 'text': {
      const entry = shape.fontFamily ? fontsOf(shape.fontFamily) : null
      if (!entry) return ''
      const outline = fontPathCommands(entry.font, shape.text, shape.x, textBaselineY(shape, entry.font), shape.fontSize)
      if (!outline.length) return ''
      return `  <g>\n    <path d="${escapeXml(commandsToPath(outline as unknown as PathCommand[]))}" ${style.join(' ')}\n  </g>`
    }
    case 'path': {
      const rule = shape.fillRule === 'evenodd' ? ' fill-rule="evenodd"' : ''
      return `  <path d="${escapeXml(commandsToPath(shape.commands))}"${rule} ${style.join(' ')}/>`
    }
    default:
      return ''
  }
}

/** Whole redraw: XML header + svg root + one line per shape, the file ends with a newline; the canvas has no name, so no <title> is written */
export function exportFromModel(doc: Doc, fontsOf: FontsOf): string {
  const lines: string[] = []
  lines.push('<?xml version="1.0" encoding="UTF-8"?>')
  lines.push(
    `<svg xmlns="${SVG_NS}" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}">`
  )
  for (const shape of doc.shapes) {
    const line = serializeShapeToText(shape, fontsOf)
    if (line) lines.push(line)
  }
  lines.push('</svg>')
  lines.push('')
  return lines.join('\n')
}

/* ---------------- patched export: in-place replacement on the DOM (6 decimals) ---------------- */

const fmt6 = (v: number): string => fmt(v, 6)

/** The 6-decimal variant: matrix → matrix(a b c d e f) */
export function matrixToTransform(m: Matrix): string {
  return `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].map((v) => String(Number(v.toFixed(6)))).join(' ')})`
}

/** The accumulated transform from the element up to root (self excluded, root included); a transform inside style, or a parse failure, is judged null */
export function ancestorMatrixChain(el: Element, root: Element): Matrix | null {
  const chain: Element[] = []
  for (let cur = el.parentElement; cur; cur = cur.parentElement) {
    chain.push(cur)
    if (cur === root) break
  }
  chain.reverse()
  let acc = identity()
  for (const node of chain) {
    if (/(?:^|;)\s*transform\s*:/i.test(node.getAttribute('style') || '')) return null
    const raw = node.getAttribute('transform')
    if (!raw) continue
    const m = parseTransformAttr(raw)
    if (!m) return null
    acc = multiply(acc, m)
  }
  return acc
}

/** Shape → a real SVGElement (6 decimals); text without its font returns null (the caller keeps the original node) */
export function createShapeElement(shape: Shape, fontsOf: FontsOf): Element | null {
  const paint: Record<string, string | number> = {
    fill: shape.type === 'line' ? 'none' : shape.fill,
    stroke: shape.stroke,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round'
  }
  if (shape.strokeWidth) paint['stroke-width'] = fmt6(shape.strokeWidth)
  if (shape.opacity !== 1) paint['opacity'] = fmt6(shape.opacity)

  const el = (tag: string, attrs: Record<string, string | number | null | undefined>): Element => {
    const node = document.createElementNS(SVG_NS, tag)
    Object.entries(attrs).forEach(([k, v]) => {
      if (v !== null && v !== undefined) node.setAttribute(k, String(v))
    })
    return node
  }

  switch (shape.type) {
    case 'rect':
      return el('rect', {
        ...paint,
        x: fmt6(shape.x),
        y: fmt6(shape.y),
        width: fmt6(shape.w),
        height: fmt6(shape.h),
        rx: fmt6(Math.min(Math.max(shape.rx, 0), Math.min(shape.w, shape.h) / 2))
      })
    case 'ellipse':
      return el('ellipse', { ...paint, cx: fmt6(shape.cx), cy: fmt6(shape.cy), rx: fmt6(shape.rx), ry: fmt6(shape.ry) })
    case 'circle':
      return el('circle', { ...paint, cx: fmt6(shape.cx), cy: fmt6(shape.cy), r: fmt6(shape.r) })
    case 'polygon':
      return el('polygon', {
        ...paint,
        points: shape.points.map((p) => `${fmt6(p.x)},${fmt6(p.y)}`).join(' ')
      })
    case 'line':
      return el('line', { ...paint, x1: fmt6(shape.x1), y1: fmt6(shape.y1), x2: fmt6(shape.x2), y2: fmt6(shape.y2) })
    case 'path': {
      const attrs: Record<string, string | number> = { ...paint, d: commandsToPath(shape.commands, 6) }
      if (shape.fillRule === 'evenodd') attrs['fill-rule'] = 'evenodd'
      return el('path', attrs)
    }
    case 'text': {
      const entry = shape.fontFamily ? fontsOf(shape.fontFamily) : null
      if (!entry) return null
      const outline = fontPathCommands(entry.font, shape.text, shape.x, textBaselineY(shape, entry.font), shape.fontSize)
      if (!outline.length) return null
      const g = document.createElementNS(SVG_NS, 'g')
      g.appendChild(el('path', { ...paint, d: commandsToPath(outline as unknown as PathCommand[], 6) }))
      return g
    }
    default:
      return null
  }
}

/* ---------------- the "did it change or not" test ---------------- */

/** Stable JSON with sorted keys — shared by the baseline comparison and the "untouched" verdict */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortDeep(value))
}

function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep)
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(v as object).sort()) out[key] = sortDeep((v as Record<string, unknown>)[key])
    return out
  }
  return v
}

/**
 * Shape fingerprint: after normalising, strip id/name/sourceKey/visible and the command ids, leaving
 * geometry + style only.
 * Recorded as the baseline at import time; recomputed and compared at export time — equal means the node is not touched at all.
 * visible is not in the fingerprint: hiding is only a view-time clear-out, it must not make a source document change its spelling on export.
 */
export function shapeSignature(shape: Shape): string {
  const normalized = normalizeDoc({ width: 64, height: 64, shapes: [shape] }, 'en').shapes[0] as
    | (Shape & { sourceKey?: string })
    | undefined
  if (!normalized) return ''
  const clone = JSON.parse(JSON.stringify(normalized)) as Shape & { sourceKey?: string }
  delete (clone as { id?: string }).id
  delete (clone as { name?: string }).name
  delete (clone as { visible?: boolean }).visible
  delete clone.sourceKey
  if (clone.type === 'path') {
    clone.commands = clone.commands.map((c) => {
      const copy = { ...(c as unknown as Record<string, unknown>) }
      delete copy.id
      return copy as unknown as PathCommand
    })
  }
  return canonicalJson(clone)
}

export interface SourceEntryRecord {
  key: string
  baseline: string
  ancestorOpacity: number
}

export interface SourceDocState {
  doc: Document
  root: Element
  entries: Map<string, SourceEntryRecord>
}

/** Dividing back the ancestor opacity: the model's opacity already multiplied the ancestor's share, and the rebuilt node still hangs under that same ancestor */
export function divideAncestorOpacity(shape: Shape, entry: SourceEntryRecord): Shape {
  const v = Number(entry.ancestorOpacity)
  if (!(v > 0) || Math.abs(v - 1) < 1e-9) return shape
  return { ...shape, opacity: Math.min(1, Math.max(0, shape.opacity / v)) }
}

/** When only geometry changed and the look did not, move the old element's presentational attributes wholesale onto the new one (including url(#) references and opacity restoration) */
export function carryOriginalPaint(oldEl: Element, newEl: Element, shape: Shape, entry: SourceEntryRecord): void {
  let baseline: Record<string, unknown>
  try {
    baseline = JSON.parse(entry.baseline)
  } catch {
    return
  }
  if (!baseline) return
  const current = normalizeDoc({ width: 64, height: 64, shapes: [shape] }, 'en').shapes[0] as unknown as Record<string, unknown>
  const paintKeys = ['fill', 'stroke', 'strokeWidth', 'opacity', 'fillRule'] as const
  if (!paintKeys.every((k) => current[k] === baseline[k])) return
  const oldFill = oldEl.getAttribute('fill') || ''
  const oldStroke = oldEl.getAttribute('stroke') || ''
  const urlPaint = /^url\(/i.test(oldFill) || /^url\(/i.test(oldStroke)
  const attrs = [
    'fill', 'fill-rule', 'clip-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
    'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit', 'paint-order', 'vector-effect',
    'marker-start', 'marker-mid', 'marker-end', 'color-interpolation', 'shape-rendering'
  ]
  attrs.forEach((name) => {
    const v = oldEl.getAttribute(name)
    if (v !== null) newEl.setAttribute(name, v)
  })
  if (urlPaint) {
    const op = oldEl.getAttribute('opacity')
    if (op !== null) newEl.setAttribute('opacity', op)
    else newEl.removeAttribute('opacity')
  }
}

/** Reorder paired siblings into model order (the comment-placeholder trick; only handled when one parent holds more than two) */
export function fixDomOrder(
  workDoc: Document,
  root: Element,
  shapes: Shape[],
  entries: Map<string, SourceEntryRecord>
): void {
  const orderOf = new Map<string, number>()
  shapes.forEach((s, i) => orderOf.set(s.id, i))
  const byParent = new Map<Element, Array<{ element: Element; order: number | undefined }>>()
  for (const shape of shapes) {
    const entry = entries.get(shape.id)
    if (!entry) continue
    const el = findByAlbedoKey(root, entry.key)
    if (!el || !el.parentNode) continue
    const parent = el.parentNode as Element
    if (!byParent.has(parent)) byParent.set(parent, [])
    byParent.get(parent)!.push({ element: el, order: orderOf.get(shape.id) })
  }
  byParent.forEach((list, parent) => {
    const seen = new Set<Element>()
    const uniq = list.filter((item) => (seen.has(item.element) ? false : (seen.add(item.element), true)))
    if (uniq.length < 2) return
    const current = uniq
      .map((item) => ({ ...item, slot: Array.prototype.indexOf.call(parent.childNodes, item.element) }))
      .sort((a, b) => a.slot - b.slot)
    const wanted = current.slice().sort((a, b) => (a.order as number) - (b.order as number))
    if (wanted.every((item, i) => item.element === current[i]!.element)) return
    const placeholders = current.map((item) => {
      const ph = workDoc.createComment('albedo-order')
      parent.replaceChild(ph, item.element)
      return ph
    })
    placeholders.forEach((ph, i) => parent.replaceChild(wanted[i]!.element, ph))
  })
}

export interface PatchedExportInput {
  source: SourceDocState
  doc: Doc
  fontsOf: FontsOf
}

/**
 * The patched export; returns **null** when there is no source document and the caller falls back to the whole redraw.
 *
 * Steps: overwrite the root size → remove <title> from the root (the canvas has no name) → reorder
 * paired siblings into model order → per shape:
 * no entry / node not found → the new element is appended to the root's end; equal fingerprint → the
 * original node stays completely untouched; changed → rebuild +
 * move appearance + inverse-transform to keep the position (if the transform chain is unsupported this degrades to "detach the node, append at root end") → remove original nodes no longer in the model → clear the pairing keys.
 */
export function exportPatched(input: PatchedExportInput): string | null {
  const { source, doc, fontsOf } = input
  if (!source?.doc) return null
  const clone = source.doc.cloneNode(true) as Document
  const root = clone.documentElement

  root.setAttribute('width', String(doc.width))
  root.setAttribute('height', String(doc.height))
  root.setAttribute('viewBox', `0 0 ${doc.width} ${doc.height}`)

  for (const child of Array.from(root.children)) {
    if (child.nodeName.toLowerCase() === 'title') root.removeChild(child)
  }

  fixDomOrder(clone, root, doc.shapes, source.entries)

  for (const shape of doc.shapes) {
    const entry = source.entries.get(shape.id)
    const old = entry ? findByAlbedoKey(root, entry.key) : null
    if (!entry || !old) {
      const fresh = createShapeElement(shape, fontsOf)
      if (fresh) root.appendChild(fresh)
      continue
    }
    if (shapeSignature(shape) === entry.baseline) continue
    const built = createShapeElement(divideAncestorOpacity(shape, entry), fontsOf)
    if (!built) continue
    carryOriginalPaint(old, built, shape, entry)
    built.setAttribute('id', old.getAttribute('id') || entry.key)
    for (const attr of ['filter', 'clip-path', 'mask']) {
      const v = old.getAttribute(attr)
      if (v !== null) built.setAttribute(attr, v)
    }
    const chain = ancestorMatrixChain(old, root)
    const inv = chain ? invert6(chain) : null
    if (inv === null) {
      old.parentNode?.removeChild(old)
      root.appendChild(built)
      continue
    }
    if (!isIdentityMatrix(inv)) built.setAttribute('transform', matrixToTransform(inv))
    old.parentNode?.replaceChild(built, old)
  }

  const liveIds = new Set(doc.shapes.map((shape) => shape.id))
  for (const [shapeId, entry] of source.entries) {
    if (liveIds.has(shapeId)) continue
    const el = findByAlbedoKey(root, entry.key)
    if (el?.parentNode) el.parentNode.removeChild(el)
  }
  Array.from(root.querySelectorAll('[data-albedo-key]')).forEach((el) => el.removeAttribute('data-albedo-key'))

  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}\n`
}

function invert6(m: Matrix): Matrix | null {
  const det = m.a * m.d - m.b * m.c
  if (Math.abs(det) <= 1e-9) return null
  return {
    a: m.d / det,
    b: -m.b / det,
    c: -m.c / det,
    d: m.a / det,
    e: (m.c * m.f - m.d * m.e) / det,
    f: (m.b * m.e - m.a * m.f) / det
  }
}

/** Serialize a command array at any precision (pathCode preview uses 2 decimals, export uses 6) */

export { commandsToPath }
