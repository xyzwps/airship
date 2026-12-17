/**
 * SVG string → PNG bytes: the step that actually lays the vectors onto a raster for PNG export.
 *
 * Uses the browser's own rasterization: the SVG string becomes a `blob:` URL (the package's CSP
 * allows `blob:` under `img-src`) handed to an Image,
 * drawn into a canvas, then `toBlob('image/png')`. The text layer is converted to outlines before
 * this step,
 * so nothing here depends on which fonts the machine has installed — the bitmap handed over and the exported SVG hold the same content.
 *
 * Environments that cannot paint a bitmap (jsdom, a window with canvas disabled) throw loudly and
 * the caller reads 「导出失败：…」;
 * we never silently write an empty file. Whether the bitmap is actually right belongs to the
 * `just shot` walkthrough; the tests only nail "what got written is that PNG byte sequence".
 */

/** The wording used when there is no 2D context / no bitmap can be painted; the caller plugs it into toast.exportFailed's {message} */
const CANNOT_RASTERIZE = 'This environment cannot paint a bitmap'

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Failed to rasterize the SVG'))
    img.src = url
  })
}

function toPngBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  if (typeof canvas.toBlob !== 'function') return Promise.resolve(null)
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'))
}

/**
 * Rasterize the SVG into PNG bytes at `scale` times; width and height use the canvas's logical
 * size,
 * so scale 1 yields a bitmap with the canvas's pixels (a 1000×1000 canvas → a 1000×1000 PNG).

 */
export async function svgToPngBytes(
  svg: string,
  width: number,
  height: number,
  scale = 1
): Promise<Uint8Array> {
  const w = Math.max(1, Math.round(Number(width) * scale))
  const h = Math.max(1, Math.round(Number(height) * scale))
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const img = await loadImage(url)
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error(CANNOT_RASTERIZE)
    ctx.drawImage(img, 0, 0, w, h)
    const blob = await toPngBlob(canvas)
    if (!blob) throw new Error(CANNOT_RASTERIZE)
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    URL.revokeObjectURL(url)
  }
}
