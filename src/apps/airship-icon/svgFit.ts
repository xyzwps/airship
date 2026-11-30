/**
 * SVG framing decisions: touches only strings, never a canvas, so jsdom can verify it.
 *
 * Why judge at all: when an `<img>` loads an SVG whose root tag has no usable numeric width/height,
 * Chromium draws it into a 300×150 default box — drawImage that onto a 256×256 canvas and the icon
 * squashes into a horizontal bar. So before rendering, pin the root tag's width/height to the
 * viewBox pair, giving the image a definite original size.
 */

export interface SvgBox {
  width: number
  height: number
  /** Where the numbers came from: viewBox / root tag width+height / neither present, square fallback */
  from: 'viewBox' | 'attr' | 'fallback'
}

const ROOT_TAG = /<svg\b[^>]*>/i
const ATTR = (name: string, tag: string): string | null =>
  new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1] ?? null

/** Is it an SVG: only checks for the root tag; comments and XML declarations don't count */
export function looksLikeSvg(text: string): boolean {
  return ROOT_TAG.test(text.trim())
}

/** Measure the original ratio of this SVG */
export function svgBox(text: string): SvgBox {
  const tag = ROOT_TAG.exec(text)?.[0] ?? ''
  const view = ATTR('viewBox', tag)
  if (view) {
    const nums = view.trim().split(/[\s,]+/).map(Number)
    const w = nums[2]
    const h = nums[3]
    if (nums.length >= 4 && Number.isFinite(w) && Number.isFinite(h) && w! > 0 && h! > 0) {
      return { width: w!, height: h!, from: 'viewBox' }
    }
  }
  const w = numberAttr(ATTR('width', tag))
  const h = numberAttr(ATTR('height', tag))
  if (w && h) return { width: w, height: h, from: 'attr' }
  return { width: 100, height: 100, from: 'fallback' }
}

/** Accept both `width="96"` and `width="96px"`; relative values like `100%` can't be resolved (no reference) */
function numberAttr(raw: string | null): number | null {
  if (!raw) return null
  const n = Number(raw.trim().replace(/px$/i, ''))
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Pin the root tag's width/height to this pair (everything else untouched) */
export function withRootSize(text: string, width: number, height: number): string {
  const m = ROOT_TAG.exec(text)
  if (!m) return text
  const tag = m[0]
    .replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, '')
    .replace(/^<svg/i, `<svg width="${width}" height="${height}"`)
  return text.slice(0, m.index) + tag + text.slice(m.index + m[0].length)
}

/** SVGs with foreignObject or external references taint the canvas — the browser refuses to yield pixels; name it early, so the error can speak plainly */
export function mayTaintCanvas(text: string): boolean {
  return /<foreignObject\b/i.test(text) || /\bhref\s*=\s*["'](?!#|data:)/i.test(text)
}
