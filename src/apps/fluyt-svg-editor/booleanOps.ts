import { ensurePaper, paperScope } from './paperRuntime.ts'

/**
 * Boolean operations: borrowing Paper.js's unite/subtract/intersect/exclude.
 *
 * Behaviour contract (matched line by line against the single-file version; the explanatory text
 * on screen is written from it):
 *   folds left to right in layer order; open paths are **force-closed** and then take part as filled areas;
 *   stroke width never expands the outline;
 *   the result contains only line and cubic bezier segments, coordinates at 4 decimals;
 *   an empty result (no commands, or area < 1e-6) returns null and the caller reads "运算结果为空".
 *
 * The value-side paperScope is only used to build and fold; types come from paper.d.ts's global namespace.
 */

export type BooleanKind = 'unite' | 'subtract' | 'intersect' | 'exclude'

export interface BooleanOperand {
  d: string
  fillRule: string
}

export interface BooleanSegment {
  type: 'M' | 'L' | 'C' | 'Z'
  x?: number
  y?: number
  x1?: number
  y1?: number
  x2?: number
  y2?: number
}

export interface BooleanOutcome {
  segments: BooleanSegment[]
  fillRule: 'nonzero' | 'evenodd'
  area: number
}

/** The coordinate convention for boolean results: 4 decimals, -0 normalised to 0 */
function round4(v: number): number {
  const r = Math.round(Number(v) * 1e4) / 1e4
  return Object.is(r, -0) ? 0 : r
}

function toPaperItem(op: BooleanOperand): paper.PathItem {
  const d = String(op?.d || '').trim()
  if (!d || !/[Mm]/.test(d)) throw new Error('Empty path operand')
  const item: paper.PathItem =
    (d.match(/[Mm]/g) || []).length > 1
      ? new paperScope.CompoundPath(d)
      : new paperScope.Path(d)
  if ('fillRule' in item) item.fillRule = op.fillRule === 'evenodd' ? 'evenodd' : 'nonzero'
  const children = item.className === 'CompoundPath' ? (item as paper.CompoundPath).children : [item as paper.Path]
  children.forEach((child) => {
    if (child.className === 'Path') (child as paper.Path).closed = true
  })
  return item
}

function segmentToCommands(prev: paper.Segment, cur: paper.Segment, out: BooleanSegment[]): void {
  const handleOut = prev.handleOut
  const handleIn = cur.handleIn
  if (handleOut.length < 1e-7 && handleIn.length < 1e-7) {
    out.push({ type: 'L', x: round4(cur.point.x), y: round4(cur.point.y) })
    return
  }
  out.push({
    type: 'C',
    x1: round4(prev.point.x + handleOut.x),
    y1: round4(prev.point.y + handleOut.y),
    x2: round4(cur.point.x + handleIn.x),
    y2: round4(cur.point.y + handleIn.y),
    x: round4(cur.point.x),
    y: round4(cur.point.y)
  })
}

function pathToCommands(path: paper.Path, out: BooleanSegment[]): void {
  const segs = path.segments
  if (!segs || !segs.length) return
  out.push({ type: 'M', x: round4(segs[0]!.point.x), y: round4(segs[0]!.point.y) })
  for (let i = 0; i < segs.length - 1; i += 1) segmentToCommands(segs[i]!, segs[i + 1]!, out)
  if (path.closed) {
    const first = segs[0]!.point
    const last = segs[segs.length - 1]!.point
    const sameEnd = Math.abs(first.x - last.x) < 1e-7 && Math.abs(first.y - last.y) < 1e-7
    if (segs.length > 1 && !sameEnd) segmentToCommands(segs[segs.length - 1]!, segs[0]!, out)
    out.push({ type: 'Z' })
  }
}

function itemToCommands(item: paper.Item, out: BooleanSegment[]): void {
  if (!item) return
  if (item.className === 'CompoundPath') {
    ;(item as paper.CompoundPath).children.forEach((child) => itemToCommands(child, out))
    return
  }
  if (item.className === 'Path') pathToCommands(item as paper.Path, out)
}

/** Sum of signed areas */
function signedAreaSum(item: paper.Item | null): number {
  if (!item) return 0
  if (item.className === 'CompoundPath') {
    return (item as paper.CompoundPath).children.reduce((sum, child) => sum + signedAreaSum(child), 0)
  }
  if (item.className === 'Path') return ((item as paper.Path).area as number) || 0
  return 0
}

/** Sum of absolute areas (the ruler used to judge emptiness) */
function absAreaSum(item: paper.Item | null): number {
  if (!item) return 0
  if (item.className === 'CompoundPath') {
    return (item as paper.CompoundPath).children.reduce((sum, child) => sum + absAreaSum(child), 0)
  }
  if (item.className === 'Path') return Math.abs(((item as paper.Path).area as number) || 0)
  return 0
}

const OPS: Record<BooleanKind, (a: paper.PathItem, b: paper.PathItem) => paper.PathItem> = {
  unite: (a, b) => a.unite(b),
  subtract: (a, b) => a.subtract(b),
  intersect: (a, b) => a.intersect(b),
  exclude: (a, b) => a.exclude(b)
}

/**
 * Run one boolean fold: ops are in layer order (what was drawn first is on the left).
 * Any step that produces nothing returns null; exceptions are thrown to the caller as they are
 * (it owes the user "布尔运算失败：…").


 */
export function runBoolean(ops: BooleanOperand[], kind: BooleanKind): BooleanOutcome | null {
  const fn = OPS[kind]
  if (!fn) throw new Error(`Unknown boolean operation: ${String(kind)}`)
  if (!Array.isArray(ops) || ops.length < 2) throw new Error('Boolean operations need at least two operands')
  ensurePaper()
  const layer = paperScope.project.activeLayer
  layer.removeChildren()
  try {
    let result: paper.PathItem | null = toPaperItem(ops[0]!)
    for (let i = 1; i < ops.length && result; i += 1) {
      result = fn(result, toPaperItem(ops[i]!))
    }
    if (!result) return null
    const abs = absAreaSum(result)
    const signedAbs = Math.abs(signedAreaSum(result))
    const area = signedAbs > 1e-6 ? signedAbs : abs
    const segments: BooleanSegment[] = []
    itemToCommands(result, segments)
    if (segments.length === 0 || abs < 1e-6) return null
    return {
      segments,
      fillRule: result.fillRule === 'evenodd' ? 'evenodd' : 'nonzero',
      area
    }
  } finally {
    layer.removeChildren()
  }
}
