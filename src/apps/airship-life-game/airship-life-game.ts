/**
 * The Life simulation kernel: constants, data, and pure functions only — it knows neither React nor the runtime.
 *
 * Three self-imposed rules:
 *   - **Only the grid, no "canvas"**: the world is n×n cells (stops 100 / 200 / 300). This place
 *     once carried an extra layer of abstraction — "a 1000×1000 pixel world, 10 px per cell" —
 *     which was one layer too many: it turned "zoom" into "shrink the world" and still needed an
 *     explanation of how big a cell actually is. Now zoom answers exactly one question:
 *     **how many pixels a cell draws on screen**.
 *   - How out-of-bounds neighbors count is **the edge stop's** business: wrap by default (opposite
 *     edges join, a glider can never crash), or wall (structures touching the edge shatter —
 *     that lesson must be visible too). Criteria: specs/airship-life-game.md LF-007 / LF-028.
 *   - Alive is only 0/1, stored flat in a Uint8Array. 300×300 is 90000 cells and one generation is
 *     720k neighbor additions; the object- and Set-based shapes fall over first at this size.
 */

/** Grid-size stops (cells per side) */
export const GRID_SIZES = [100, 200, 300] as const
export type GridSize = (typeof GRID_SIZES)[number]

/**
 * The edge stop: what happens when neighbor-counting walks outside the grid.
 *   - `wrap`: opposite edges join, the whole grid is a torus — a glider leaving the bottom-right
 *     continues at the top-left and can never crash.
 *   - `wall`: nothing lies outside, structures touching the edge shatter — also a lesson to show.
 * It's a property of the board itself (it travels with the board), otherwise one generation could
 * count half its cells by wall and half by wrap.
 */
export type Edge = 'wrap' | 'wall'

/** A board: side length, edge stop, flattened cells */
export interface Board {
  readonly n: number
  readonly edge: Edge
  readonly cells: Uint8Array
}

/** Skip fine grid lines when a cell is smaller than this many pixels — there the line is thicker than the cell and only smears */
export const GRID_LINE_MIN_PX = 6
/** When fine lines can't draw, a tick line every this many cells still holds the line — otherwise you can't tell how big this field is */
export const MAJOR_EVERY = 10

/** An empty board */
export function emptyBoard(n: number, edge: Edge = 'wrap'): Board {
  return { n, edge, cells: new Uint8Array(n * n) }
}

export function inBounds(board: Board, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < board.n && y < board.n
}

/** Read one cell; out of bounds follows the edge stop: wrap continues on the opposite edge, wall counts nothing there */
export function cellAt(board: Board, x: number, y: number): number {
  const { n, edge } = board
  if (x < 0 || x >= n || y < 0 || y >= n) {
    if (edge !== 'wrap') return 0
    // Wrapping once is enough: neighbors differ by at most one cell, and the grid is bigger than any pattern
    const wx = x < 0 ? x + n : x >= n ? x - n : x
    const wy = y < 0 ? y + n : y >= n ? y - n : y
    if (wx < 0 || wx >= n || wy < 0 || wy >= n) return 0
    return board.cells[wy * n + wx]!
  }
  return board.cells[y * n + x]!
}

/** Live cells in the eight-neighborhood */
export function neighbors(board: Board, x: number, y: number): number {
  let m = 0
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue
      m += cellAt(board, x + dx, y + dy)
    }
  }
  return m
}

/**
 * One-generation rule (B3/S23): a live cell survives with 2 or 3 live neighbors; a dead cell is
 * born with exactly 3. Its own key exists because beyond "the running generation" the UI can pin
 * down one cell and explain why.
 */
export function survives(live: number, wasAlive: boolean): boolean {
  return wasAlive ? live === 2 || live === 3 : live === 3
}

/** Advance one generation, return a new board (never in place: editing and simulating sharing one reference would trample each other) */
export function step(board: Board): Board {
  const { n, cells } = board
  const next = new Uint8Array(n * n)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x
      next[i] = survives(neighbors(board, x, y), cells[i] === 1) ? 1 : 0
    }
  }
  return { n, edge: board.edge, cells: next }
}

/** Advance k generations */
export function steps(board: Board, k: number): Board {
  let cur = board
  for (let i = 0; i < k; i++) cur = step(cur)
  return cur
}

export function countAlive(board: Board): number {
  let m = 0
  for (let i = 0; i < board.cells.length; i++) m += board.cells[i]!
  return m
}

export function sameBoard(a: Board, b: Board): boolean {
  if (a.n !== b.n || a.cells.length !== b.cells.length) return false
  for (let i = 0; i < a.cells.length; i++) if (a.cells[i] !== b.cells[i]) return false
  return true
}

/** Does any cell on the whole grid still live */
export function isDead(board: Board): boolean {
  return countAlive(board) === 0
}

/**
 * Set one cell alive/dead, return a new board; null when the cell already looks like that or is out
 * of bounds. The UI uses "null or not" to decide whether to swap state — during a drag the mouse
 * ticks in on every move, and nothing changed shouldn't wake the whole React tree.
 */
export function paintCell(board: Board, x: number, y: number, alive: boolean): Board | null {
  if (!inBounds(board, x, y)) return null
  const i = y * board.n + x
  const want = alive ? 1 : 0
  if (board.cells[i] === want) return null
  const cells = new Uint8Array(board.cells)
  cells[i] = want
  return { n: board.n, edge: board.edge, cells }
}

/** Screen pixels → cell coordinates (floored); null when out of bounds */
export function cellOfPoint(px: number, py: number, cellPx: number, board: Board) {
  const x = Math.floor(px / cellPx)
  const y = Math.floor(py / cellPx)
  return inBounds(board, x, y) ? { x, y } : null
}

/**
 * A shape: `rows` is the picture row by row, `#` alive, `.` dead; left-aligned, trailing dead cells
 * of a row may be omitted. Strings rather than coordinate arrays because the library runs to about
 * twenty entries: the picture itself is the thing you look at, a coordinate list is all noise — and
 * a typo in a picture is visible to the eye, a typo in coordinates isn't.
 */
export interface Shape {
  readonly rows: readonly string[]
}

/** Expand a shape into live-cell coordinates relative to its top-left */
export function shapeCells(shape: Shape): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = []
  shape.rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) if (row[x] === '#') out.push({ x, y })
  })
  return out
}

/** A shape's bounding box (width × height, in cells) */
export function shapeSize(shape: Shape): { w: number; h: number } {
  const h = shape.rows.length
  const w = shape.rows.reduce((max, row) => Math.max(max, row.length), 0)
  return { w, h }
}

/**
 * Stamp a shape onto the board; `at` is the cell coordinate its top-left lands on.
 * Cells falling outside the grid are dropped silently (not an error: everything in the library fits
 * in range by design, and going out of bounds only happens when a user picks an edge as the anchor —
 * then whatever fits is all there is to give).
 */
export function stamp(board: Board, shape: Shape, atX: number, atY: number): Board {
  const cells = new Uint8Array(board.cells)
  for (const cell of shapeCells(shape)) {
    const x = atX + cell.x
    const y = atY + cell.y
    if (inBounds(board, x, y)) cells[y * board.n + x] = 1
  }
  return { n: board.n, edge: board.edge, cells }
}

/** Where the top-left sits when a shape is centered in the grid (bounding box centered, not the corner cell centered) */
export function centeredAt(n: number, shape: Shape): { x: number; y: number } {
  const { w, h } = shapeSize(shape)
  return { x: Math.floor((n - w) / 2), y: Math.floor((n - h) / 2) }
}

/**
 * Reproducible pseudorandom (xorshift32).
 * Used instead of Math.random: random fill is a "give the learner a starting point" feature —
 * the same seed must produce the same picture, otherwise cases can't pin anything and a user can
 * never describe "that pattern I just saw".
 */
export function makeRandom(seed: number): () => number {
  let s = seed >>> 0 || 0x9e3779b9
  return () => {
    s ^= s << 13
    s >>>= 0
    s ^= s >>> 17
    s ^= s << 5
    s >>>= 0
    return s / 0x100000000
  }
}

/** Randomly fill the whole grid at a density (density 0~1) */
export function randomBoard(n: number, density: number, seed: number, edge: Edge = 'wrap'): Board {
  const board = emptyBoard(n, edge)
  const rand = makeRandom(seed)
  for (let i = 0; i < board.cells.length; i++) board.cells[i] = rand() < density ? 1 : 0
  return board
}

/**
 * Shape fingerprint: translate the live cells so the bounding box's top-left sits at the origin,
 * squash into a string, and record where that box landed. A spaceship shifts one cell as a whole
 * every 4 generations, so absolute coordinates never repeat — compare the shape itself:
 * period and drift are two different things.
 */
export function shapeOf(board: Board): { key: string; x: number; y: number; cells: number } {
  const { n, cells } = board
  let minX = n
  let minY = n
  let maxX = -1
  let maxY = -1
  let count = 0
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (cells[y * n + x] !== 1) continue
      count++
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  if (count === 0) return { key: '', x: 0, y: 0, cells: 0 }
  let s = ''
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) s += cells[y * n + x] === 1 ? '1' : '0'
    s += '/'
  }
  return { key: s, x: minX, y: minY, cells: count }
}

export interface Measurement {
  /** Smallest generation count after which the shape repeats; null if it never repeats by maxGens */
  period: number | null
  /** How many cells the whole shape drifts per period (nonzero for spaceships, 0 for still lifes and in-place oscillators) */
  drift: { x: number; y: number } | null
  /** Generation of total extinction; null if it never died */
  diedAt: number | null
}

/**
 * Run from generation 0 and measure this configuration's period, per-period drift, and extinction
 * generation.
 *
 * Every number in the pattern library's notes comes from this (cases LF-015 through LF-019 pin
 * them), not from anyone's good memory. It only judges "what this thing actually does" — keep it
 * out of the per-frame hot path.
 */
export function measure(board: Board, maxGens: number): Measurement {
  const seen = new Map<string, { gen: number; x: number; y: number }>()
  const first = shapeOf(board)
  seen.set(first.key, { gen: 0, x: first.x, y: first.y })
  let cur = board
  for (let gen = 1; gen <= maxGens; gen++) {
    cur = step(cur)
    const shape = shapeOf(cur)
    if (shape.cells === 0) return { period: null, drift: null, diedAt: gen }
    const hit = seen.get(shape.key)
    if (hit) {
      const period = gen - hit.gen
      return {
        period,
        drift: { x: (shape.x - hit.x) / period, y: (shape.y - hit.y) / period },
        diedAt: null
      }
    }
    seen.set(shape.key, { gen, x: shape.x, y: shape.y })
  }
  return { period: null, drift: null, diedAt: null }
}

/** Live-cell counts generation by generation — useful both to cases and to "what is this thing doing" */
export function liveCounts(board: Board, gens: number): number[] {
  const out: number[] = [countAlive(board)]
  let cur = board
  for (let i = 0; i < gens; i++) {
    cur = step(cur)
    out.push(countAlive(cur))
  }
  return out
}
