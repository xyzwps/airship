import { describe, expect, it } from 'vitest'
import {
  ALL_LINES,
  MAX_TAIL_LINES,
  TAIL_CHOICES,
  containerActionArgs,
  logsArgs,
  pullArgs,
  rmiArgs,
  tailLabel
} from '../cli'

/**
 * The gate before any process starts (node environment, no UI).
 *
 * Measured: `wslc logs -n 0` / `-n abc` only yields 8 lines of usage plus exit code 1 (see the sample in tests/fixtures),
 * worthless to the user, so illegal input must be stopped at the command-assembly step —
 * if the command cannot be assembled, not a single process starts.
 */

describe('Log request assembly and validation', () => {
  it('WL-006 out-of-range line counts are stopped at the assembly step', () => {
    const bad = [-1, 1.5, MAX_TAIL_LINES + 1, Number.NaN]
    for (const tailLines of bad) {
      let message = ''
      try {
        logsArgs({ follow: false, containerRef: 'c1', tailLines, timestamps: false })
      } catch (err) {
        message = err instanceof Error ? err.message : String(err)
      }
      expect(message, `line count ${tailLines} must not be assembled into a command`).toContain('Log line count must be an integer')
      expect(message).toContain(String(MAX_TAIL_LINES))
      // what comes back is not wslc's 8 lines of usage
      expect(message).not.toContain('使用情况')
    }
  })

  it('a line count of 0 means all, and then no line-count argument is emitted at all', () => {
    expect(tailLabel(ALL_LINES)).toBe('All')
    expect(TAIL_CHOICES).toEqual([100, 200, 500, 1000, 2000, ALL_LINES])
    expect(logsArgs({ follow: false, containerRef: 'c1', tailLines: ALL_LINES, timestamps: true })).toEqual([
      'logs',
      '-t',
      'c1'
    ])
  })

  it('WL-005 an empty container reference cannot build a command', () => {
    for (const ref of ['', '   ']) {
      expect(() =>
        logsArgs({ follow: false, containerRef: ref, tailLines: 100, timestamps: false })
      ).toThrow('Container reference must not be empty.')
      expect(() =>
        logsArgs({ follow: true, containerRef: ref, timestamps: false, sinceEpochSeconds: 1_700_000_000 })
      ).toThrow('Container reference must not be empty.')
    }
  })

  it('WL-029 no positive start point, no live command', () => {
    for (const since of [0, -1, 1.5, undefined]) {
      expect(() =>
        logsArgs({ follow: true, containerRef: 'c1', timestamps: false, sinceEpochSeconds: since })
      ).toThrow('Live logs need a start point')
    }
  })
})

describe('Input gates for the remaining commands', () => {
  it('CA-007 an empty container ID blocks all four actions', () => {
    for (const action of ['start', 'stop', 'restart', 'remove'] as const) {
      for (const id of ['', '   ']) {
        expect(() => containerActionArgs(action, id)).toThrow('Container ID must not be empty.')
      }
    }
    // only deleting a running container carries -f; the other three never do
    expect(containerActionArgs('remove', ' c1 ')).toEqual(['remove', 'c1'])
    expect(containerActionArgs('remove', 'c1', true)).toEqual(['remove', '-f', 'c1'])
    expect(containerActionArgs('stop', 'c1', true)).toEqual(['stop', 'c1'])
  })

  it('IM-008 image references are trimmed and handed over one at a time; an empty reference builds no command', () => {
    expect(pullArgs('  redis:7  ')).toEqual(['pull', 'redis:7'])
    expect(rmiArgs('  redis:7')).toEqual(['rmi', 'redis:7'])
    expect(rmiArgs('redis:7', true)).toEqual(['rmi', '-f', 'redis:7'])
    expect(() => pullArgs('   ')).toThrow('Image reference must not be empty.')
    expect(() => rmiArgs('')).toThrow('Image reference must not be empty.')
  })
})
