import { describe, expect, it } from 'vitest'
import {
  countAlive,
  emptyBoard,
  liveCounts,
  measure,
  neighbors,
  randomBoard,
  sameBoard,
  shapeCells,
  shapeOf,
  shapeSize,
  stamp,
  step,
  steps,
  type Board,
  type Edge
} from '../airship-life-game'
import { GROUPS, PATTERNS, patternPlacement, patternsOf, type Pattern } from '../patterns'

/**
 * The "simulation and pattern library" half of the LF booklet (the UI half lives in
 * life-ui.test.tsx).
 *
 * This file never looks at the UI: it pins "no note from memory" — every period, drift,
 * extinction generation, and live count stated in the library gets re-measured here on the same
 * simulation engine.
 */

/** Cases measure on the smallest grid stop: switching stops mustn't change a pattern's behavior, but the criterion picks the strictest stop */
const N = 100
/**
 * The library's notes measure "what this thing does on its own", so they're measured on **wall**:
 * wrap would let a methuselah collide with itself again from the opposite edge once it reaches the
 * border, and that number stops being a property of the pattern itself.
 */
const WALL: Edge = 'wall'

function board(rows: string[], atX = 0, atY = 0, edge: Edge = WALL): Board {
  return stamp(emptyBoard(N, edge), { rows }, atX, atY)
}

/** Spread a pattern onto an empty grid at its library anchor */
function shapeBoard(pattern: Pattern, edge: Edge = WALL): Board {
  const at = patternPlacement(pattern, N)
  return stamp(emptyBoard(N, edge), pattern, at.x, at.y)
}

const named = (id: string): Pattern => PATTERNS.find((p) => p.id === id)!

describe('Rules and edges (LF-007 / LF-008 / LF-009 / LF-028 / LF-030)', () => {
  it('LF-007 On the wall stop, the corner trio counts only neighbors inside the grid', () => {
    const g = board(['##', '#..'], 0, 0)
    expect(neighbors(g, 0, 0)).toBe(2)
    // Outside the grid there are no cells to count, and no neighbor wraps back from the bottom-right
    expect(neighbors(g, N - 1, N - 1)).toBe(0)
    const next = step(g)
    expect(next.cells[0]).toBe(1)
    expect(next.cells[1]).toBe(1)
    expect(next.cells[N]).toBe(1)
    // (1,1) fills three neighbors and is born
    expect(next.cells[N + 1]).toBe(1)
  })

  it('LF-008 Three in a row flips sideways and upright, returning within 2 generations', () => {
    const g = board(['###'], 40, 40)
    const one = step(g)
    const two = step(one)
    // Generation 1 is a vertical column of three
    expect(shapeOf(one).key).toBe(shapeOf(board(['#', '#', '#'], 41, 40)).key)
    // Generation 2 is horizontal again, not one cell out of place
    expect(sameBoard(two, g)).toBe(true)
  })

  it('LF-009 Two adjacent cells die out; a 2×2 block never moves', () => {
    expect(countAlive(step(board(['##'], 40, 40)))).toBe(0)
    const block = board(['##', '##'], 40, 40)
    expect(sameBoard(steps(block, 10), block)).toBe(true)
  })

  it('LF-028 On the wrap stop, an edge cell connects from the opposite side', () => {
    const wrap = board(['#'], N - 1, N - 1, 'wrap')
    const wall = board(['#'], N - 1, N - 1, 'wall')
    // The one neighbor the top-left counts is the bottom-right cell wrapped around
    expect(neighbors(wrap, 0, 0)).toBe(1)
    expect(neighbors(wall, 0, 0)).toBe(0)
    // The other side too: among the bottom-right cell's own neighbors, (0,0) is visible under wrap
    expect(neighbors(wrap, N - 1, N - 1)).toBe(0)
  })

  it('LF-030 The same glider: 200 generations on wrap still 5 cells, on wall it smashes at the edge', () => {
    const glider = named('glider')
    const onWrap = steps(shapeBoard(glider, 'wrap'), 200)
    const onWall = steps(shapeBoard(glider, WALL), 200)
    expect(countAlive(onWrap)).toBe(5)
    expect(countAlive(onWall)).not.toBe(5)
  })
})

describe('Grid size and the random starting point (LF-006 / LF-016)', () => {
  it('LF-006 Every pattern is nonempty and fits the smallest stop, and no group is empty', () => {
    const groupIds = GROUPS.map((g) => g.id)
    expect(groupIds).toEqual(['still', 'oscillator', 'spaceship', 'methuselah', 'gun'])
    for (const p of PATTERNS) {
      expect(shapeCells(p).length, p.name).toBeGreaterThan(0)
      const { w, h } = shapeSize(p)
      expect(w, p.name).toBeLessThanOrEqual(100)
      expect(h, p.name).toBeLessThanOrEqual(100)
      expect(groupIds, p.name).toContain(p.group)
    }
    for (const g of groupIds) expect(patternsOf(g).length, g).toBeGreaterThan(0)
  })

  it('LF-016 The same seed and density filled twice are identical cell for cell', () => {
    expect(sameBoard(randomBoard(100, 0.3, 7), randomBoard(100, 0.3, 7))).toBe(true)
    expect(sameBoard(randomBoard(100, 0.3, 7), randomBoard(100, 0.3, 8))).toBe(false)
    const cells = countAlive(randomBoard(100, 0.3, 3))
    // Density 0.3 across 10000 cells: neither empty nor full
    expect(cells).toBeGreaterThan(1000)
    expect(cells).toBeLessThan(100 * 100)
  })
})

describe('The numbers in the notes were measured (LF-018 / LF-019 / LF-020 / LF-021 / LF-022)', () => {
  it('LF-018 Still lifes have period 1; each oscillator has its own', () => {
    const expect1: Record<string, number> = {
      block: 1,
      boat: 1,
      beehive: 1,
      loaf: 1,
      blinker: 2,
      toad: 2,
      beacon: 2,
      pulsar: 3,
      pentadecathlon: 15
    }
    for (const [id, period] of Object.entries(expect1)) {
      const p = named(id)
      const m = measure(shapeBoard(p), 60)
      expect(m.period, `${p.name} period`).toBe(period)
      // Period 1 means a fixed point — only then may a note say "motionless"
      if (period === 1) expect(sameBoard(step(shapeBoard(p)), shapeBoard(p)), p.name).toBe(true)
    }
  })

  it('LF-019 Spaceships travel what the note claims per period', () => {
    const glider = measure(shapeBoard(named('glider')), 40)
    expect(glider.period).toBe(4)
    // drift is "per generation"; multiply by the period for "per period": one cell down-right
    expect(glider.drift!.x * glider.period!).toBe(1)
    expect(glider.drift!.y * glider.period!).toBe(1)

    const lwss = measure(shapeBoard(named('lwss')), 40)
    expect(lwss.period).toBe(4)
    expect(lwss.drift!.x * lwss.period!).toBe(2)
    expect(lwss.drift!.y * lwss.period!).toBe(0)
  })

  it('LF-020 Diehard dies out clean at 130; acorn and the R-pentomino keep changing long after', () => {
    expect(measure(shapeBoard(named('diehard')), 200).diedAt).toBe(130)
    for (const id of ['acorn', 'r-pentomino']) {
      const p = named(id)
      const g = shapeBoard(p)
      expect(measure(g, 200).period, p.name).toBeNull()
      expect(countAlive(steps(g, 300)), p.name).toBeGreaterThan(0)
    }
  })

  it('LF-021 Pulsar live counts walk 48 → 56 → 72 → 48', () => {
    expect(liveCounts(shapeBoard(named('pulsar')), 3).slice(0, 4)).toEqual([48, 56, 72, 48])
  })

  it('LF-022 The gun adds one glider every 30 generations, anchored at the top-left', () => {
    const gun = named('gosper-gun')
    expect(patternPlacement(gun, N)).toEqual({ x: 1, y: 1 })
    const counts = liveCounts(shapeBoard(gun), 90)
    expect([counts[0], counts[30], counts[60], counts[90]]).toEqual([36, 41, 46, 51])
    // The extra 5 cells are exactly a glider's cell count
    expect(counts[30]! - counts[0]!).toBe(5)
    expect(counts[60]! - counts[30]!).toBe(5)
  })

  it('LF-022 A bigger grid does not change the gun behavior (still +5 every 30 gens on 300×300)', () => {
    const gun = named('gosper-gun')
    const at = patternPlacement(gun, 300)
    const counts = liveCounts(stamp(emptyBoard(300), gun, at.x, at.y), 60)
    expect(counts[30]! - counts[0]!).toBe(5)
    expect(counts[60]! - counts[30]!).toBe(5)
  })
})
