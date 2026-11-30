import { useCallback, useEffect, useRef, useState, type JSX, type MouseEvent, type ReactNode } from 'react'
import {
  LANG_LABEL,
  LANG_MODE_LABEL,
  LANG_MODES,
  THEME_LABEL,
  THEME_ORDER,
  useDict,
  useLang,
  useTheme,
  type LangMode,
  type ThemeMode
} from '@airship/sdk'
import {
  GRID_LINE_MIN_PX,
  GRID_SIZES,
  MAJOR_EVERY,
  cellOfPoint,
  centeredAt,
  countAlive,
  emptyBoard,
  paintCell,
  randomBoard,
  stamp,
  step,
  type Board,
  type Edge
} from './airship-life-game'
import { patternById, patternPlacement, patternsOf, GROUPS, type Pattern, type PatternGroup } from './patterns'
import { STR } from './lang'
import { version as appVersion } from './package.json'
import './airship-life-game.css'

/**
 * Conway's Game of Life.
 *
 * Three things, and the UI revolves around exactly these three: run generations, place classic
 * patterns, paint cells by hand.
 *
 * The world is **only the grid**: n×n cells, stops 100 / 200 / 300. There is no "zoom stop" family of
 * keys — how many pixels a cell gets is computed from the viewport (the whole grid fills the short
 * side and centers within it); what players can tune is only "how many cells this grid has" and "how
 * big this window opens". The grid extent always carries a border; fine grid lines are drawn only
 * when cells are big enough, otherwise a tick line every ten cells holds the line.
 *
 * UI wording goes through lang.ts and the SDK's language machinery, so switching the language
 * re-paints every sentence on screen — including the notice held in state: it is stored as
 * {key, vars}/{nameKey}, never as finished text. The canvas draws cells, not words; nothing there
 * needs translating.
 */

const SPEEDS = [
  { id: 'slow', label: 'Slow', ms: 400 },
  { id: 'medium', label: 'Medium', ms: 150 },
  { id: 'fast', label: 'Fast', ms: 50 }
] as const

/** The notice lives in state across language switches: store the handle, translate at render time.
 *  nameKey points at a dictionary entry interpolated as {name} (a pattern's display name). */
type Msg = { key: string; vars?: Record<string, unknown>; nameKey?: string }

/** What fraction of cells a random fill lights up */
const RANDOM_DENSITY = 0.3

/**
 * From the very first frame a glider sits on the grid (generation 0, not running).
 * A blank grid on first open shows nothing, and a learner wouldn't know what to do; give something
 * that moves — press play and it goes, a couple of paint strokes and your own marks join in at once.
 */
function startBoard(n: number, edge: Edge): Board {
  const glider = patternById('glider')
  if (!glider) return emptyBoard(n, edge)
  const at = patternPlacement(glider, n)
  return stamp(emptyBoard(n, edge), glider, at.x, at.y)
}

/** This app draws its own language switcher; the words are the SDK's shared vocabulary (LA-002) */
function LangSwitch({ className = 'select' }: { className?: string }) {
  const { mode, lang, setMode } = useLang()
  return (
    <select
      className={className}
      aria-label={LANG_LABEL[lang]}
      title={LANG_LABEL[lang]}
      value={mode}
      onChange={(e) => setMode(e.target.value as LangMode)}
    >
      {LANG_MODES.map((m) => (
        <option key={m} value={m}>
          {LANG_MODE_LABEL[lang][m]}
        </option>
      ))}
    </select>
  )
}

export default function LifeApp(): JSX.Element {
  const { mode: themeMode, resolved, setMode: setThemeMode } = useTheme()
  const { t } = useDict(STR)

  const [n, setN] = useState<number>(GRID_SIZES[0]!)
  const [edge, setEdge] = useState<Edge>('wrap')
  const [board, setBoard] = useState<Board>(() => startBoard(GRID_SIZES[0]!, 'wrap'))
  const [gen, setGen] = useState(0)
  const [running, setRunning] = useState(false)
  const [speedIdx, setSpeedIdx] = useState(1)
  /** Pixels per cell: not a stop the player picks, a result computed from the viewport */
  const [cellPx, setCellPx] = useState(6)
  /** The accordion group currently expanded; null = all collapsed */
  const [openGroup, setOpenGroup] = useState<PatternGroup | null>(GROUPS[0]!.id)
  const [notice, setNotice] = useState<Msg | null>(null)
  /** Settings view: an overlay inside this window — no second window, no route */
  const [settingsOpen, setSettingsOpen] = useState(false)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  /** Whether this stroke paints or erases: decided by the cell under the press, kept for the whole stroke */
  const paintRef = useRef<{ active: boolean; alive: boolean }>({ active: false, alive: true })
  /** The previous drop point, used to fill cells a fast drag skipped over */
  const lastCellRef = useRef<{ x: number; y: number } | null>(null)
  const noticeTimer = useRef<number | null>(null)
  const seed = useRef(1)

  const flash = useCallback((msg: Msg) => {
    setNotice(msg)
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(null), 2800)
  }, [])

  /** Read a stored notice in the language spoken right now — switching re-paints it without another click */
  const say = (m: Msg): string => t(m.key, m.nameKey ? { ...m.vars, name: t(m.nameKey) } : m.vars)

  const live = countAlive(board)

  /* ---------- Cell size: the whole grid fills the viewport's short side; the long side's slack is split by centering ---------- */

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const compute = () => {
      const side = Math.min(el.clientWidth, el.clientHeight)
      setCellPx(Math.max(1, Math.floor(side / n)))
    }
    compute()
    if (typeof ResizeObserver === 'undefined') return // jsdom lacks it: the cases assert only text and arithmetic
    const observer = new ResizeObserver(compute)
    observer.observe(el)
    return () => observer.disconnect()
  }, [n])

  /* ---------- Draw ---------- */

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const size = n * cellPx
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(size * dpr)
    canvas.height = Math.round(size * dpr)
    canvas.style.width = `${size}px`
    canvas.style.height = `${size}px`
    // jsdom has no 2D context: the UI cases assert only text and stop states; "actually painted" belongs to just shot
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const style = getComputedStyle(document.documentElement)
    const readVar = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
    const paper = readVar('--bg-elev', '#ffffff')
    const ink = readVar('--ok', '#4d7a5e')
    const minor = readVar('--border', 'rgba(0, 0, 0, 0.1)')
    const major = readVar('--border-strong', 'rgba(0, 0, 0, 0.18)')
    const frame = readVar('--accent', '#4a6fa5')

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = paper
    ctx.fillRect(0, 0, size, size)

    ctx.fillStyle = ink
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (board.cells[y * n + x] !== 1) continue
        ctx.fillRect(x * cellPx, y * cellPx, cellPx, cellPx)
      }
    }

    // Fine grid lines: skip them when cells are tiny — then the line is thicker than the cell
    if (cellPx >= GRID_LINE_MIN_PX) {
      ctx.strokeStyle = minor
      ctx.lineWidth = 1
      ctx.beginPath()
      for (let i = 1; i < n; i++) {
        if (i % MAJOR_EVERY === 0) continue
        const p = Math.round(i * cellPx) + 0.5
        ctx.moveTo(0, p)
        ctx.lineTo(size, p)
        ctx.moveTo(p, 0)
        ctx.lineTo(p, size)
      }
      ctx.stroke()
    }

    // Tick lines: one every ten cells, always drawable — at the small stop they're the only cue to "how big this grid is"
    const majorPx = cellPx * MAJOR_EVERY
    if (majorPx >= 3) {
      ctx.strokeStyle = major
      ctx.lineWidth = 1
      ctx.beginPath()
      for (let i = MAJOR_EVERY; i < n; i += MAJOR_EVERY) {
        const p = Math.round(i * cellPx) + 0.5
        ctx.moveTo(0, p)
        ctx.lineTo(size, p)
        ctx.moveTo(p, 0)
        ctx.lineTo(p, size)
      }
      ctx.stroke()
    }

    // The grid extent marker: a border ring, present at every size
    ctx.strokeStyle = frame
    ctx.lineWidth = 2
    ctx.strokeRect(1, 1, size - 2, size - 2)
  }, [board, cellPx, n])

  useEffect(() => {
    draw()
  }, [draw, resolved])

  /* ---------- Run generations ---------- */

  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => {
      setBoard((prev) => step(prev))
      setGen((g) => g + 1)
    }, SPEEDS[speedIdx]!.ms)
    return () => window.clearInterval(timer)
  }, [running, speedIdx])

  // When everything dies it stops on its own: the running key springs back, and the UI never shows "running against an empty grid"
  useEffect(() => {
    if (running && live === 0) {
      setRunning(false)
      flash({ key: 'notice.died' })
    }
  }, [running, live, flash])

  const stepOnce = useCallback(() => {
    setBoard((prev) => step(prev))
    setGen((g) => g + 1)
  }, [])

  /* ---------- Paint and erase ---------- */

  const cellOf = useCallback(
    (e: MouseEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect()
      return cellOfPoint(e.clientX - rect.left, e.clientY - rect.top, cellPx, board)
    },
    [cellPx, board]
  )

  const paintAt = useCallback(
    (x: number, y: number, alive: boolean) => {
      setBoard((prev) => paintCell(prev, x, y, alive) ?? prev)
    },
    []
  )

  /**
   * Within one stroke, connect the cells it passes over.
   * On fast drags the browser only reports the first and last point; skip the middle cells and the
   * drawn line breaks into segments — what the player sees is "I clearly dragged through it".
   */
  const paintLine = useCallback(
    (from: { x: number; y: number } | null, to: { x: number; y: number }, alive: boolean) => {
      if (!from) {
        paintAt(to.x, to.y, alive)
        return
      }
      const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y))
      for (let i = 1; i <= steps; i++) {
        const x = Math.round(from.x + ((to.x - from.x) * i) / steps)
        const y = Math.round(from.y + ((to.y - from.y) * i) / steps)
        paintAt(x, y, alive)
      }
    },
    [paintAt]
  )

  const onMouseDown = useCallback(
    (e: MouseEvent<HTMLCanvasElement>) => {
      if (e.button !== 0) return
      const hit = cellOf(e)
      if (!hit) return
      const want = board.cells[hit.y * n + hit.x] !== 1
      paintRef.current = { active: true, alive: want }
      lastCellRef.current = hit
      paintAt(hit.x, hit.y, want)
    },
    [cellOf, board, n, paintAt]
  )

  const onMouseMove = useCallback(
    (e: MouseEvent<HTMLCanvasElement>) => {
      if (!paintRef.current.active) return
      const hit = cellOf(e)
      if (!hit) return
      paintLine(lastCellRef.current, hit, paintRef.current.alive)
      lastCellRef.current = hit
    },
    [cellOf, paintLine]
  )

  useEffect(() => {
    const stop = () => {
      paintRef.current.active = false
      lastCellRef.current = null
    }
    window.addEventListener('mouseup', stop)
    return () => window.removeEventListener('mouseup', stop)
  }, [])

  /* ---------- Pattern library, grid size and canvas operations ---------- */

  const placePattern = useCallback(
    (pattern: Pattern) => {
      const at = patternPlacement(pattern, n)
      // Clicking a pattern = a fresh starting point: the grid then holds only it, generations recount from 0, and a running sim stops.
      // Don't stack onto existing cells — two patterns both centered would bite into each other (a block plus a glider leaves 6 cells),
      // and what the learner sees is "two patterns mashed into a mess", not the pattern's own behavior.
      // To add something elsewhere, paint it yourself with the left button.
      setBoard(stamp(emptyBoard(n, edge), pattern, at.x, at.y))
      setGen(0)
      setRunning(false)
      flash({ key: 'notice.swapped', nameKey: `pattern.${pattern.id}.name` })
    },
    [flash, n, edge]
  )

  const changeGridSize = useCallback(
    (next: number) => {
      if (next === n) return
      setN(next)
      setBoard(startBoard(next, edge))
      setGen(0)
      setRunning(false)
      flash({ key: 'notice.gridSwitched', vars: { size: next } })
    },
    [flash, n, edge]
  )

  const clearBoard = useCallback(() => {
    setBoard(emptyBoard(n, edge))
    setGen(0)
    setRunning(false)
    flash({ key: 'notice.cleared' })
  }, [flash, n])

  const rollRandom = useCallback(() => {
    seed.current += 1
    setBoard(randomBoard(n, RANDOM_DENSITY, seed.current, edge))
    setGen(0)
    setRunning(false)
    flash({ key: 'notice.random' })
  }, [flash, n, edge])

  /** Switching the edge stop neither clears the grid nor touches the generation: it changes "how the next step counts neighbors", not what's drawn now */
  const changeEdge = useCallback(
    (next: Edge) => {
      if (next === edge) return
      setEdge(next)
      setBoard((prev) => (prev.edge === next ? prev : { n: prev.n, edge: next, cells: prev.cells }))
    },
    [edge]
  )

  return (
    <div className="life">
      <div className="life__bar">
        <Key testId="play" label={running ? t('btn.pause') : t('btn.play')} on={running} onClick={() => setRunning((r) => !r)}>
          {running ? (
            <svg {...glyph}>
              <rect x="3.6" y="3.6" width="8.8" height="8.8" rx="1" {...strokeCfg} />
            </svg>
          ) : (
            <svg {...glyph}>
              <path d="M5.2 3.1v9.8L13 8Z" {...strokeCfg} />
            </svg>
          )}
        </Key>
        <Key testId="step" label={t('btn.step')} onClick={stepOnce}>
          <svg {...glyph}>
            <path d="M4.2 3.1v9.8L10.4 8Z" {...strokeCfg} />
            <path d="M12.6 3.2v9.6" {...strokeCfg} />
          </svg>
        </Key>
        <Key
          testId="random"
          label={t('btn.random', { pct: Math.round(RANDOM_DENSITY * 100) })}
          onClick={rollRandom}
        >
          <svg {...glyph}>
            <rect x="2.6" y="2.6" width="10.8" height="10.8" rx="2" {...strokeCfg} />
            <circle cx="6" cy="6" r="0.9" fill="currentColor" stroke="none" />
            <circle cx="10" cy="10" r="0.9" fill="currentColor" stroke="none" />
            <circle cx="10" cy="6" r="0.9" fill="currentColor" stroke="none" />
          </svg>
        </Key>
        <Key testId="clear" label={t('btn.clear')} onClick={clearBoard}>
          <svg {...glyph}>
            <path d="M2.8 4.3h10.4M6.4 4.3V2.8h3.2v1.5" {...strokeCfg} />
            <path d="M4.2 4.3l.7 8.4h6.2l.7-8.4" {...strokeCfg} />
          </svg>
        </Key>

        <span className="life__sep" />
        <div className="life__segset" role="group" aria-label={t('bar.gridSize')}>
          {GRID_SIZES.map((size) => (
            <button
              key={size}
              type="button"
              className={`life__seg${size === n ? ' life__seg--on' : ''}`}
              data-test={`grid-${size}`}
              title={t('grid.title', { size })}
              aria-pressed={size === n}
              onClick={() => changeGridSize(size)}
            >
              {size}×{size}
            </button>
          ))}
        </div>
        <div className="life__segset" role="group" aria-label={t('bar.edges')}>
          <button
            type="button"
            className={`life__seg${edge === 'wrap' ? ' life__seg--on' : ''}`}
            data-test="edge-wrap"
            title={t('edge.wrap.title')}
            aria-pressed={edge === 'wrap'}
            onClick={() => changeEdge('wrap')}
          >
            {t('edge.wrap')}
          </button>
          <button
            type="button"
            className={`life__seg${edge === 'wall' ? ' life__seg--on' : ''}`}
            data-test="edge-wall"
            title={t('edge.wall.title')}
            aria-pressed={edge === 'wall'}
            onClick={() => changeEdge('wall')}
          >
            {t('edge.wall')}
          </button>
        </div>
        <div className="life__segset" role="group" aria-label={t('bar.speed')}>
          {SPEEDS.map((s, i) => (
            <button
              key={s.id}
              type="button"
              className={`life__seg${i === speedIdx ? ' life__seg--on' : ''}`}
              data-test={`speed-${s.label}`}
              title={t('speed.title', { label: t(`speed.${s.id}`), ms: s.ms })}
              aria-pressed={i === speedIdx}
              onClick={() => setSpeedIdx(i)}
            >
              {t(`speed.${s.id}`)}
            </button>
          ))}
        </div>

        <div className="life__stat mono" data-test="stat">
          {t('stat.line', { gen, live, n, cellPx })}
        </div>
        <Key testId="settings" label={t('settings.title')} onClick={() => setSettingsOpen(true)}>
          <svg {...glyph}>
            <circle cx="8" cy="8" r="2.6" {...strokeCfg} />
            <path
              d="M8 1.6v2M8 12.4v2M1.6 8h2M12.4 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4"
              {...strokeCfg}
            />
          </svg>
        </Key>
      </div>

      <div className="life__main">
        <div className="life__stage" ref={stageRef}>
          <canvas
            ref={canvasRef}
            className="life__canvas"
            data-test="canvas"
            aria-label={t('canvas.aria', { n, gen, live })}
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
          />
        </div>

        <aside className="life__lib">
          <div className="life__lib-title">{t('lib.title')}</div>
          {/*
            Accordion: one group expanded at a time. With fifteen patterns fully spread the panel is
            a wall of text and the rows you want get buried; a collapsed group keeps no nodes at all,
            so its patterns are simply unreadable on the UI.
          */}
          {GROUPS.map((group) => {
            const items = patternsOf(group.id)
            const expanded = openGroup === group.id
            const gname = t(`group.name.${group.id}`)
            return (
              <section key={group.id} className="life__group">
                <button
                  type="button"
                  className="life__group-head"
                  data-test={`group-${group.id}`}
                  aria-expanded={expanded}
                  title={expanded ? t('group.collapse', { name: gname }) : t('group.expand', { name: gname, count: items.length })}
                  onClick={() => setOpenGroup(expanded ? null : group.id)}
                >
                  <svg className={`life__chevron${expanded ? ' life__chevron--on' : ''}`} {...glyph}>
                    <path d="M6 3.6 10.6 8 6 12.4" {...strokeCfg} />
                  </svg>
                  <span className="life__group-name">{gname}</span>
                  <span className="life__group-count mono">{items.length}</span>
                </button>
                {expanded &&
                  items.map((pattern) => (
                    <button
                      key={pattern.id}
                      type="button"
                      className="life__pattern"
                      data-test={`pattern-${pattern.id}`}
                      title={t(`pattern.${pattern.id}.note`)}
                      onClick={() => placePattern(pattern)}
                    >
                      <span className="life__pattern-name">{t(`pattern.${pattern.id}.name`)}</span>
                      <span className="life__pattern-note">{t(`pattern.${pattern.id}.note`)}</span>
                    </button>
                  ))}
              </section>
            )
          })}
          <div className="life__hint hint">
            {t('hint.click')}
            <br />
            {t('hint.paint')}
            <br />
            {t('hint.size')}
          </div>
        </aside>
      </div>

      {settingsOpen && (
        <div className="life__settings" data-test="settings-view">
          <div className="life__settings-title">{t('settings.title')}</div>
          <div className="life__settings-row">
            <span className="life__settings-label">{t('settings.language')}</span>
            <LangSwitch className="select life__lang" />
          </div>
          <div className="life__settings-row">
            <span className="life__settings-label">{t('settings.theme')}</span>
            {/* The three mode names are the SDK's shared vocabulary (same words as the host titlebar): they stay English */}
            <select
              className="select life__lang"
              data-test="theme-mode"
              aria-label={t('settings.theme')}
              title={t('settings.theme')}
              value={themeMode}
              onChange={(e) => setThemeMode(e.target.value as ThemeMode)}
            >
              {THEME_ORDER.map((mode) => (
                <option key={mode} value={mode}>
                  {THEME_LABEL[mode]}
                </option>
              ))}
            </select>
          </div>
          <div className="life__settings-row">
            <span className="life__settings-label">{t('settings.appVersion')}</span>
            <span className="life__settings-value mono" data-test="app-version">
              {t('settings.version', { version: appVersion })}
            </span>
          </div>
          <button
            type="button"
            className="btn life__settings-close"
            data-test="settings-close"
            onClick={() => setSettingsOpen(false)}
          >
            {t('settings.back')}
          </button>
        </div>
      )}

      {notice && (
        <div className="life__notice" data-test="notice">
          {say(notice)}
        </div>
      )}
    </div>
  )
}

/* ---------- Tool keys: the UI shows only a glyph, so the hover tip and accessible name are mandatory ---------- */

const glyph = { width: 17, height: 17, viewBox: '0 0 16 16', 'aria-hidden': true } as const
const strokeCfg = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.3,
  strokeLinecap: 'round',
  strokeLinejoin: 'round'
} as const

interface KeyProps {
  testId: string
  label: string
  on?: boolean
  children: ReactNode
  onClick: () => void
}

function Key({ testId, label, on, children, onClick }: KeyProps): JSX.Element {
  return (
    <button
      type="button"
      className={`icon-btn${on ? ' icon-btn--on' : ''}`}
      data-test={testId}
      title={label}
      aria-label={label}
      aria-pressed={on === undefined ? undefined : on}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
