import { centeredAt, type Shape } from './airship-life-game'

/**
 * The classic-pattern library — the set used for learning.
 *
 * Three rules:
 *   1. **Every shape has a source**: the glider, pulsar, pentadecathlon, lightweight spaceship,
 *      diehard, acorn, R-pentomino, and Gosper gun use coordinates published in open tutorials;
 *      the still lifes and a couple of oscillators came from exhaustively testing every fixed point
 *      / every relative placement of two blocks inside 4×4. A shape without a source doesn't enter
 *      the library — drawing a "gun" from memory easily produces something else entirely.
 *   2. **Every number in a note was measured**: period, drift per period, extinction generation,
 *      live-count trajectory — all produced on this machine by `measure()` / `liveCounts()`, and
 *      cases LF-011 through LF-014 check them one by one. Get a number wrong and the test goes red;
 *      it never waits for a user to notice.
 *   3. A note describes only behavior visible on screen — no history, no names of people.
 */

export type PatternGroup = 'still' | 'oscillator' | 'spaceship' | 'methuselah' | 'gun'

/** Group display names and order (panel order = learning path: still → moves-in-place → travels → lasts long → builds) */
export const GROUPS: { id: PatternGroup; name: string }[] = [
  { id: 'still', name: 'Still lifes' },
  { id: 'oscillator', name: 'Oscillators' },
  { id: 'spaceship', name: 'Spaceships' },
  { id: 'methuselah', name: 'Methusalehs' },
  { id: 'gun', name: 'Guns' }
]

export interface Pattern extends Shape {
  /** Stable id, written into cases and the booklet */
  id: string
  /** Display name */
  name: string
  group: PatternGroup
  /** One-line note: only behavior the UI genuinely shows may be stated here */
  note: string
  /**
   * Drop anchor. Centered by default; patterns meant to "travel far in one direction" (guns) land
   * top-left — otherwise the gliders crash into the edge the moment they leave, and what the learner
   * sees is the wall, not the gun.
   */
  anchor?: 'center' | 'top-left'
}

export const PATTERNS: Pattern[] = [
  {
    id: 'block',
    name: 'Block',
    group: 'still',
    rows: ['##', '##'],
    note: 'Four cells in a 2×2, identical every generation'
  },
  {
    id: 'boat',
    name: 'Boat',
    group: 'still',
    rows: ['##.', '#.#', '.#.'],
    note: 'Five cells, crooked, and it never moves either'
  },
  {
    id: 'beehive',
    name: 'Beehive',
    group: 'still',
    rows: ['.##.', '#..#', '.##.'],
    note: 'Six cells in a ring, motionless'
  },
  {
    id: 'loaf',
    name: 'Loaf',
    group: 'still',
    rows: ['.##.', '#..#', '#.#.', '.#..'],
    note: 'Seven cells, crooked-er than the boat, still motionless'
  },
  {
    id: 'blinker',
    name: 'Blinker',
    group: 'oscillator',
    rows: ['###'],
    note: 'Three cells, sideways then upright, a 2-generation cycle'
  },
  {
    id: 'toad',
    name: 'Toad',
    group: 'oscillator',
    rows: ['.###', '###.'],
    note: 'Two staggered rows, flips inside 2 generations'
  },
  {
    id: 'beacon',
    name: 'Beacon',
    group: 'oscillator',
    rows: ['##..', '##..', '..##', '..##'],
    note: 'Two blocks offset two cells diagonally, opening and closing on a 2-generation cycle'
  },
  {
    id: 'pulsar',
    name: 'Pulsar',
    group: 'oscillator',
    rows: [
      '..###...###..',
      '.............',
      '#....#.#....#',
      '#....#.#....#',
      '#....#.#....#',
      '..###...###..',
      '.............',
      '..###...###..',
      '#....#.#....#',
      '#....#.#....#',
      '#....#.#....#',
      '.............',
      '..###...###..'
    ],
    note: 'A 48-cell symmetric flower; live counts cycle 48 → 56 → 72, one round every 3 generations'
  },
  {
    id: 'pentadecathlon',
    name: 'Pentadecathlon',
    group: 'oscillator',
    rows: ['..#....#..', '##.####.##', '..#....#..'],
    note: 'A long bar that hitches twice before releasing; it takes 15 generations to return'
  },
  {
    id: 'glider',
    name: 'Glider',
    group: 'spaceship',
    rows: ['.#.', '..#', '###'],
    note: 'Five cells, the smallest spaceship, one cell down-right every 4 generations'
  },
  {
    id: 'lwss',
    name: 'Lightweight spaceship',
    group: 'spaceship',
    rows: ['#..#.', '....#', '#...#', '.####'],
    note: 'Nine cells, pushes ahead faster than the glider: two cells right every 4 generations'
  },
  {
    id: 'r-pentomino',
    name: 'R-pentomino',
    group: 'methuselah',
    rows: ['.##', '##.', '.#.'],
    note: 'A five-cell seed, still changing at generation 200, smashing a swath along the edges'
  },
  {
    id: 'acorn',
    name: 'Acorn',
    group: 'methuselah',
    rows: ['.#.....', '...#...', '##..###'],
    note: 'Seven cells that scatter a cloud of gliders, still unsettled at generation 300'
  },
  {
    id: 'diehard',
    name: 'Diehard',
    group: 'methuselah',
    rows: ['......#.', '##......', '.#...###'],
    note: 'Struggles until generation 130, then nothing remains'
  },
  {
    id: 'gosper-gun',
    name: 'Gosper glider gun',
    group: 'gun',
    rows: [
      '........................#...........',
      '......................#.#...........',
      '............##......##............##',
      '...........#...#....##............##',
      '##........#.....#...##..............',
      '##........#...#.##....#.#...........',
      '..........#.....#.......#...........',
      '...........#...#....................',
      '............##......................'
    ],
    note: 'A 36-cell machine that spits out a glider every 30 generations',
    anchor: 'top-left'
  }
]

/** Get a pattern by id; null when missing (the UI never guesses) */
export function patternById(id: string): Pattern | null {
  return PATTERNS.find((p) => p.id === id) ?? null
}

/** Patterns of one group, in library order */
export function patternsOf(group: PatternGroup): Pattern[] {
  return PATTERNS.filter((p) => p.group === group)
}

/**
 * Which cell the pattern's top-left lands on when dropped.
 *
 * Bounding box centered by default; the `anchor: 'top-left'` ones (guns) hug the top-left corner,
 * because the gliders they fire travel down-right for a long haul — centering means crashing into
 * the wall right out of the gate, and the learner should see "the gun firing", not "a wall".
 * This lives in the data layer so the UI and the cases read the same drop point (LF-019).
 */
export function patternPlacement(pattern: Pattern, n: number): { x: number; y: number } {
  return pattern.anchor === 'top-left' ? { x: 1, y: 1 } : centeredAt(n, pattern)
}
