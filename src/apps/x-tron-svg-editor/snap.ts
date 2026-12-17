import type { Box } from './geom.ts'

/**
 * Snapping: candidate lines come from the edges/centres of other shapes and the canvas (kind "shape"),
 * the nodes of the drag itself (kind "node") and the grid (kind "grid"). Priority shape > node > grid — at equal distance a shape line wins over a grid line.
 * The threshold is converted by the caller from screen pixels into user units (disabled or a threshold ≤0 returns the input unchanged).
 */

export type SnapKind = 'shape' | 'node' | 'grid'

export interface SnapCandidateSource {
  x: number
  y: number
  w: number
  h: number
}

export interface SnapOptions {
  enabled: boolean
  threshold: number
  grid: { enabled?: boolean; size: number }
  /** the bounding boxes of the other shapes and the canvas (excluding whatever is being dragged) */
  targets: SnapCandidateSource[]
  /** the drag's own shape vertices (node-level candidates) */
  points?: Array<{ x: number; y: number } | null>
  /** the canvas itself: three shape-level candidate lines at 0, width/2, width (or height) */
  artboard?: { w: number; h: number } | null
}

export interface SnapGuide {
  axis: 'x' | 'y'
  value: number
  kind: SnapKind
}

interface SnapHit {
  delta: number
  value: number
  kind: SnapKind
  distance: number
}

const KIND_PRIORITY: Record<SnapKind, number> = { shape: 3, node: 2, grid: 1 }

/** Candidate values on one axis: the targets' edges/centres/edges + the canvas's 0/middle/width + the points' vertices */
export function snapCandidates(opts: SnapOptions, axis: 'x' | 'y'): Array<{ value: number; kind: SnapKind }> {
  const out: Array<{ value: number; kind: SnapKind }> = []
  const push = (v: number, kind: SnapKind): void => {
    if (Number.isFinite(v)) out.push({ value: v, kind })
  }
  for (const t of opts.targets || []) {
    if (!t) continue
    if (axis === 'x') {
      push(t.x, 'shape')
      push(t.x + t.w / 2, 'shape')
      push(t.x + t.w, 'shape')
    } else {
      push(t.y, 'shape')
      push(t.y + t.h / 2, 'shape')
      push(t.y + t.h, 'shape')
    }
  }
  const ab = opts.artboard
  if (ab) {
    if (axis === 'x') {
      push(0, 'shape')
      push(ab.w / 2, 'shape')
      push(ab.w, 'shape')
    } else {
      push(0, 'shape')
      push(ab.h / 2, 'shape')
      push(ab.h, 'shape')
    }
  }
  for (const p of opts.points || []) {
    if (!p) continue
    push(axis === 'x' ? p.x : p.y, 'node')
  }
  return out
}

/** Find the nearest candidate (grid included) within a set of "measurements"; returns the correction and its source */
function bestSnap(measures: number[], candidates: Array<{ value: number; kind: SnapKind }>, grid: { enabled?: boolean; size: number } | undefined, threshold: number): SnapHit | null {
  if (!(threshold > 0)) return null
  let best: SnapHit | null = null
  const consider = (delta: number, value: number, kind: SnapKind): void => {
    const dist = Math.abs(delta)
    if (dist > threshold + 1e-7) return
    if (!best || dist < best.distance - 1e-7 || (dist <= best.distance + 1e-7 && KIND_PRIORITY[kind] > KIND_PRIORITY[best.kind])) {
      best = { delta, value, kind, distance: dist }
    }
  }
  for (const m of measures) {
    for (const c of candidates) consider(c.value - m, c.value, c.kind)
    if (grid && grid.enabled !== false && grid.size > 0) {
      const g = Math.round(m / grid.size) * grid.size
      consider(g - m, g, 'grid')
    }
  }
  return best
}

function guide(hit: SnapHit | null, axis: 'x' | 'y'): SnapGuide | null {
  if (!hit) return null
  const h = hit as SnapHit
  return { axis, value: h.value, kind: h.kind }
}

/** Guides with the same axis and value (within 0.001) are drawn once */
export function dedupeGuides(guides: Array<SnapGuide | null>): SnapGuide[] {
  const seen = new Set<string>()
  const kept: SnapGuide[] = []
  for (const g of guides) {
    if (!g) continue
    const key = `${g.axis}:${Math.round(g.value * 1e3)}`
    if (seen.has(key)) continue
    seen.add(key)
    kept.push(g)
  }
  return kept
}

export interface MoveSnapResult {
  dx: number
  dy: number
  guides: SnapGuide[]
}

/** Dragging as a whole: uses the {x, y, w, h} edges/centre lines as measurements, returns the corrected dx/dy and the guides to draw */
export function snapMove(box: Box, dx: number, dy: number, opts: SnapOptions): MoveSnapResult {
  if (!opts.enabled || !box) return { dx, dy, guides: [] }
  const threshold = Number(opts.threshold) || 0
  if (threshold <= 0) return { dx, dy, guides: [] }
  const xs = snapCandidates(opts, 'x')
  const ys = snapCandidates(opts, 'y')
  const hitX = bestSnap([box.x + dx, box.x + box.w / 2 + dx, box.x + box.w + dx], xs, opts.grid, threshold)
  const hitY = bestSnap([box.y + dy, box.y + box.h / 2 + dy, box.y + box.h + dy], ys, opts.grid, threshold)
  return {
    dx: dx + (hitX ? hitX.delta : 0),
    dy: dy + (hitY ? hitY.delta : 0),
    guides: dedupeGuides([guide(hitX, 'x'), guide(hitY, 'y')])
  }
}

export interface ResizeSnapResult {
  bounds: Box
  guides: SnapGuide[]
}

/** Handle scaling: only the two dragged edges snap (handles is a direction key like 'se'), minimum 1 user unit */
export function snapResize(bounds: Box, handles: string, opts: SnapOptions): ResizeSnapResult {
  if (!opts.enabled || !bounds || !handles) return { bounds, guides: [] }
  const threshold = Number(opts.threshold) || 0
  if (threshold <= 0) return { bounds, guides: [] }
  const xs = snapCandidates(opts, 'x')
  const ys = snapCandidates(opts, 'y')
  const MIN = 1
  let left = bounds.x
  let right = bounds.x + bounds.w
  let top = bounds.y
  let bottom = bounds.y + bounds.h
  const guides: SnapGuide[] = []
  if (handles.includes('w')) {
    const hit = bestSnap([left], xs, opts.grid, threshold)
    if (hit) {
      left += hit.delta
      guides.push(guide(hit, 'x')!)
    }
  }
  if (handles.includes('e')) {
    const hit = bestSnap([right], xs, opts.grid, threshold)
    if (hit) {
      right += hit.delta
      guides.push(guide(hit, 'x')!)
    }
  }
  if (handles.includes('n')) {
    const hit = bestSnap([top], ys, opts.grid, threshold)
    if (hit) {
      top += hit.delta
      guides.push(guide(hit, 'y')!)
    }
  }
  if (handles.includes('s')) {
    const hit = bestSnap([bottom], ys, opts.grid, threshold)
    if (hit) {
      bottom += hit.delta
      guides.push(guide(hit, 'y')!)
    }
  }
  if (right - left < MIN) right = left + MIN
  if (bottom - top < MIN) bottom = top + MIN
  return { bounds: { x: left, y: top, w: right - left, h: bottom - top }, guides: dedupeGuides(guides) }
}

/** Single-point snapping (node dragging) */

export function snapPoint(point: { x: number; y: number } | null, opts: SnapOptions): { point: { x: number; y: number } | null; guides: SnapGuide[] } {
  if (!opts.enabled || !point) return { point, guides: [] }
  const threshold = Number(opts.threshold) || 0
  if (threshold <= 0) return { point, guides: [] }
  const hitX = bestSnap([point.x], snapCandidates(opts, 'x'), opts.grid, threshold)
  const hitY = bestSnap([point.y], snapCandidates(opts, 'y'), opts.grid, threshold)
  return {
    point: { x: point.x + (hitX ? hitX.delta : 0), y: point.y + (hitY ? hitY.delta : 0) },
    guides: dedupeGuides([guide(hitX, 'x'), guide(hitY, 'y')])
  }
}
