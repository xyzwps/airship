import paperScope from 'paper/dist/paper-core'

/**
 * The Paper.js runtime seam: boolean operations and SVG import share one offscreen project.
 *
 * The real environment uses a 1×1 canvas; environments without a 2D context (jsdom and friends)
 * start from a Size —
 * both are only the substrate for geometry math; nothing here paints to a screen.
 *
 * Why `paper/dist/paper-core` rather than the main entry: the main entry (paper-full) carries the
 * PaperScript compiler,
 * whose bundled acorn generates a keyword table with `new Function` **at module load time** — the
 * package's CSP
 * (script-src 'self', no unsafe-eval) blows that up the moment the window starts (caught by the
 * 2026-11-07 screenshot walkthrough).
 * All we use here is Path/CompoundPath geometry plus project.importSVG; the core build covers it, no eval needed.
 *
 * The value is called `paperScope`: the name `paper` is left to paper.d.ts's global type
 * namespace,
 * so one file does not occupy both ends at once.

 */

let ready = false

export function ensurePaper(): void {
  if (ready) return
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null
  const ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null
  if (canvas && ctx) {
    canvas.width = 1
    canvas.height = 1
    paperScope.setup(canvas)
  } else {
    paperScope.setup(new paperScope.Size(1, 1))
  }
  paperScope.view.matrix = new paperScope.Matrix()
  ready = true
}

export { paperScope }
