/**
 * Renderer-side rasterization: SVG → PNG at each size, using the window's own Chromium, no native deps.
 *
 * This choice has a cost, stated plainly: when the canvas won't yield pixels (tainted), the only move
 * is to raise an error — no fallback. And "the `@resvg/resvg-js` that used to live in this repo"
 * retired on 2026-11-26 together with the icon-conversion scripts (AGENTS.md machine facts: no
 * conversion step anywhere in the repo, rendering lives in external tooling — this app IS that tool).
 *
 * jsdom has no 2D canvas, so this layer stays out of the test cases: the criteria sit on the pure
 * functions in `ico.ts` / `svgFit.ts`, and "actually painted" belongs to the screenshot walkthrough.
 */
import { ICON_FRAME_SIZES, type IcoFrame } from './ico.ts'
import { mayTaintCanvas, svgBox, withRootSize } from './svgFit.ts'

export const TAINTED_MESSAGE =
  "Can't draw this SVG: it contains foreignObject or external references, and the browser won't give up its pixels."
export const BROKEN_SVG_MESSAGE = "This SVG won't load: the root tag is unclosed, or the syntax is broken."

/** One SVG, square PNGs at `sizes` (transparent background, aspect kept, centered) */
export async function svgToFrames(svgText: string, sizes: readonly number[] = ICON_FRAME_SIZES): Promise<IcoFrame[]> {
  if (mayTaintCanvas(svgText)) throw new Error(TAINTED_MESSAGE)
  const box = svgBox(svgText)
  const url = URL.createObjectURL(new Blob([withRootSize(svgText, box.width, box.height)], { type: 'image/svg+xml' }))
  try {
    const img = await load(url)
    const frames: IcoFrame[] = []
    for (const size of sizes) frames.push({ size, png: await paint(img, box, size) })
    return frames
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** A single `icon.png`: same drawing as the ico frames, only the side length comes from the UI */
export async function svgToPng(svgText: string, size: number): Promise<Uint8Array> {
  const [frame] = await svgToFrames(svgText, [size])
  return frame!.png
}

function load(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(BROKEN_SVG_MESSAGE))
    img.src = url
  })
}

async function paint(img: HTMLImageElement, box: SvgSize, size: number): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No 2D canvas on this machine; nothing can be rendered.')
  // naturalWidth is 0 in some engines for SVGs without width/height — fall back to the viewBox pair
  const w = img.naturalWidth || box.width
  const h = img.naturalHeight || box.height
  const k = Math.min(size / w, size / h)
  const dw = Math.max(1, Math.round(w * k))
  const dh = Math.max(1, Math.round(h * k))
  ctx.clearRect(0, 0, size, size)
  ctx.drawImage(img, Math.round((size - dw) / 2), Math.round((size - dh) / 2), dw, dh)
  return pngBytes(canvas)
}

type SvgSize = { width: number; height: number }

async function pngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  let blob: Blob | null
  try {
    blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  } catch {
    throw new Error(TAINTED_MESSAGE)
  }
  if (!blob) throw new Error(TAINTED_MESSAGE)
  return new Uint8Array(await blob.arrayBuffer())
}
