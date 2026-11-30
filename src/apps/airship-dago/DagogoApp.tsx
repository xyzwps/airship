import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { useTheme } from '@airship/sdk'
import { useAppAutotest } from '@airship/sdk'
import { markPerf } from '@airship/sdk'
import type { AppApi } from '@airship/contract'
import { renderTrayIcon } from '@airship/sdk'
import {
  backgroundUrl,
  deleteBackground,
  exportToFile,
  importFromFile,
  loadTasks,
  pickBackground,
  saveTasks
} from './storage'
import { formatHeaderDate, formatTaskTimes, isToday } from './time'
import { createId, DEFAULT_ENCOURAGEMENT, type Task } from './types'
import './airship-dago.css'

/**
 * Dago — desktop edition.
 *
 * Differences from the Expo version, one by one:
 *   - Haptic feedback dropped: desktops have no vibration motor.
 *   - Long-press-to-delete became an inline "Delete" button: a mouse has no long-press semantics.
 *   - The Android home-screen widget became a tray icon: it shows how many were checked off today; clicking recalls the window.
 *   - "Share file" dropped: Windows has no system share sheet; only "save to file" remains.
 *   - The theme follows the title-bar toggle (light/dark) instead of a standalone switch; the palette keeps Dago's own warm paper feel.
 *   - Data format and export file structure are identical to the Expo version, so old data imports directly.
 */
export default function DagogoApp({ api }: { api: AppApi }): JSX.Element {
  const { resolved } = useTheme()

  const [tasks, setTasks] = useState<Task[]>([])
  const [hydrated, setHydrated] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [editingTask, setEditingTask] = useState<Task | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [encouragement, setEncouragement] = useState(DEFAULT_ENCOURAGEMENT)
  const [editingEncouragement, setEditingEncouragement] = useState(false)
  const [encouragementDraft, setEncouragementDraft] = useState('')
  const [background, setBackground] = useState<string | null>(null)
  const [bgUrl, setBgUrl] = useState<string | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const tasksRef = useRef<Task[]>([])
  const saveErrorShown = useRef(false)

  const flash = useCallback((text: string) => {
    setNotice(text)
    setTimeout(() => setNotice(null), 2600)
  }, [])

  /* ---------- Tray: the stand-in for the Android widget ---------- */

  const syncTray = useCallback(
    (list: Task[]) => {
      const doneToday = list.filter((t) => t.completedAt && isToday(t.completedAt)).length
      void renderTrayIcon(String(doneToday), { done: doneToday > 0 })
        .then((iconDataUrl) =>
          api.tray.set({
            tooltip: `Dago · ${doneToday} checked off today, ${list.length} total`,
            iconDataUrl,
            focusOnClick: true
          })
        )
        .catch(() => undefined)
    },
    [api]
  )

  useEffect(() => {
    return () => {
      void api.tray.clear().catch(() => undefined)
    }
  }, [api])

  /* ---------- Load settings and data ---------- */

  useEffect(() => {
    let alive = true

    void api.settings
      .get<{ encouragement?: string; background?: string | null }>('prefs', {
        encouragement: DEFAULT_ENCOURAGEMENT,
        background: null
      })
      .then((prefs) => {
        if (!alive) return
        if (prefs.encouragement?.trim()) setEncouragement(prefs.encouragement)
        setBackground(prefs.background ?? null)
      })
      .catch(() => undefined)

    void loadTasks(api)
      .then((loaded) => {
        if (!alive) return
        tasksRef.current = loaded
        setTasks(loaded)
        setHydrated(true)
        syncTray(loaded)
      })
      .catch((err: unknown) => {
        if (!alive) return
        setHydrated(true)
        setLoadError(err instanceof Error ? err.message : String(err))
      })

    return () => {
      alive = false
    }
  }, [api, syncTray])

  useEffect(() => {
    let alive = true
    void backgroundUrl(api, background).then((url) => alive && setBgUrl(url))
    return () => {
      alive = false
    }
  }, [api, background])

  /* ---------- Mutations ---------- */

  const commit = useCallback(
    (next: Task[]) => {
      tasksRef.current = next
      setTasks(next)
      syncTray(next)
      saveTasks(api, next).catch(() => {
        if (saveErrorShown.current) return
        saveErrorShown.current = true
        flash('Save failed: this change may not have reached the local file')
      })
    },
    [api, flash, syncTray]
  )

  const handleAdd = () => {
    const title = draft.trim()
    if (!title || !hydrated) return
    const task: Task = { id: createId(), title, createdAt: new Date().toISOString(), completedAt: null }
    commit([task, ...tasksRef.current])
    setDraft('')
  }

  const handleToggle = (task: Task) => {
    const completing = task.completedAt === null
    commit(
      tasksRef.current.map((t) =>
        t.id === task.id ? { ...t, completedAt: completing ? new Date().toISOString() : null } : t
      )
    )
  }

  const handleDelete = (task: Task) => {
    if (!window.confirm(`Delete "${task.title}"? The created and completed times go with it.`)) return
    commit(tasksRef.current.filter((t) => t.id !== task.id))
  }

  const saveEdit = () => {
    const title = editDraft.trim()
    if (!editingTask || !title) return
    if (title !== editingTask.title) {
      commit(tasksRef.current.map((t) => (t.id === editingTask.id ? { ...t, title } : t)))
    }
    setEditingTask(null)
    setEditDraft('')
  }

  /* ---------- Import / export / background / encouragement ---------- */

  const runExport = async () => {
    setBusy(true)
    try {
      const name = await exportToFile(api, tasksRef.current)
      if (name) flash(`Exported: ${name}`)
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Export failed')
    } finally {
      setBusy(false)
    }
  }

  const runImport = async () => {
    setBusy(true)
    try {
      const imported = await importFromFile(api)
      if (!imported) return
      // Import appends instead of overwriting; id clashes were already re-stamped during normalization
      commit([...imported, ...tasksRef.current])
      flash(`Imported ${imported.length} tasks`)
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setBusy(false)
    }
  }

  const runPickBackground = async () => {
    setBusy(true)
    try {
      const fileName = await pickBackground(api)
      if (!fileName) return
      const previous = background
      setBackground(fileName)
      void api.settings.set('prefs', { encouragement, background: fileName })
      if (previous) void deleteBackground(api, previous)
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to set the background')
    } finally {
      setBusy(false)
    }
  }

  const runClearBackground = async () => {
    const previous = background
    setBackground(null)
    void api.settings.set('prefs', { encouragement, background: null })
    if (previous) void deleteBackground(api, previous)
  }

  const saveEncouragement = () => {
    const text = encouragementDraft.trim()
    if (!text) return
    setEncouragement(text)
    setEditingEncouragement(false)
    void api.settings.set('prefs', { encouragement: text, background })
  }

  /* ---------- Screenshot-mode automation: verify against real data ---------- */

  useAppAutotest(
    'airship-dago',
    async () => {
      // Build three records (two pending, one done today) through the real save + tray pipeline
      const now = new Date()
      const earlier = new Date(now.getTime() - 3600_000).toISOString()
      const sample: Task[] = [
        { id: 't1', title: 'Send the weekly report', createdAt: earlier, completedAt: null },
        { id: 't2', title: 'Call Mom back', createdAt: earlier, completedAt: null },
        { id: 't3', title: 'Pay the utility bills', createdAt: earlier, completedAt: now.toISOString() }
      ]
      await saveTasks(api, sample)
      markPerf('3 records saved')
      tasksRef.current = sample
      setTasks(sample)
      syncTray(sample)
    },
    setNotice
  )

  /* ---------- Render ---------- */

  const pending = tasks.filter((t) => t.completedAt === null)
  const done = tasks.filter((t) => t.completedAt !== null)
  const doneToday = done.filter((t) => t.completedAt && isToday(t.completedAt)).length

  return (
    <div className="dagogo" data-mode={resolved}>
      {bgUrl && <div className="dagogo__bg" style={{ backgroundImage: `url("${bgUrl}")` }} />}

      <div className="dagogo__inner">
        <header className="dagogo__head">
          <div>
            <div className="dagogo__date">{formatHeaderDate()}</div>
            {editingEncouragement ? (
              <div className="row" style={{ marginTop: 6 }}>
                <input
                  className="input dagogo__enc-input"
                  value={encouragementDraft}
                  autoFocus
                  onChange={(e) => setEncouragementDraft(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && saveEncouragement()}
                />
                <button type="button" className="btn btn--primary" onClick={saveEncouragement}>
                  Save
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => setEditingEncouragement(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="dagogo__enc"
                title="Click to edit this line"
                onClick={() => {
                  setEncouragementDraft(encouragement)
                  setEditingEncouragement(true)
                }}
              >
                {encouragement}
              </button>
            )}
          </div>

          <div className="row">
            <span className="dagogo__count">
              Today {doneToday} / {tasks.length}
            </span>
            <button type="button" className="btn btn--ghost" onClick={() => setPanelOpen((v) => !v)}>
              {panelOpen ? 'Hide' : 'Data'}
            </button>
          </div>
        </header>

        {panelOpen && (
          <div className="dagogo__panel card">
            <div className="row row--wrap">
              <button type="button" className="btn" disabled={busy} onClick={() => void runExport()}>
                Export to file
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => void runImport()}>
                Import from file
              </button>
              <span className="spacer" />
              <button type="button" className="btn" disabled={busy} onClick={() => void runPickBackground()}>
                Change background
              </button>
              {background && (
                <button type="button" className="btn btn--ghost" onClick={() => void runClearBackground()}>
                  Remove background
                </button>
              )}
            </div>
            <p className="hint" style={{ margin: '8px 0 0' }}>
              The export format matches the mobile app (app: 打勾勾 / version: 1), so files move freely between the two.
            </p>
          </div>
        )}

        {notice && <div className="dagogo__notice">{notice}</div>}
        {loadError && <div className="dagogo__notice dagogo__notice--bad">Load failed: {loadError}</div>}

        <div className="dagogo__add row">
          <input
            className="input dagogo__add-input"
            placeholder="Note a to-do here, press Enter to add"
            value={draft}
            disabled={!hydrated}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
          />
          <button type="button" className="btn btn--primary" disabled={!hydrated || !draft.trim()} onClick={handleAdd}>
            Add
          </button>
        </div>

        {!hydrated ? (
          <div className="placeholder">
            <div className="spinner" />
          </div>
        ) : tasks.length === 0 ? (
          <div className="dagogo__empty">Nothing here yet. Write one above and press Enter.</div>
        ) : (
          <div className="dagogo__lists">
            <TaskSection
              label="To do"
              tasks={pending}
              onToggle={handleToggle}
              onDelete={handleDelete}
              onEdit={(t) => {
                setEditingTask(t)
                setEditDraft(t.title)
              }}
            />
            <TaskSection
              label="Done"
              tasks={done}
              onToggle={handleToggle}
              onDelete={handleDelete}
              onEdit={(t) => {
                setEditingTask(t)
                setEditDraft(t.title)
              }}
            />
          </div>
        )}
      </div>

      {editingTask && (
        <div className="dagogo__modal" onClick={() => setEditingTask(null)}>
          <div className="dagogo__modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="card__title">Edit</div>
            <input
              className="input"
              style={{ width: '100%' }}
              value={editDraft}
              autoFocus
              onChange={(e) => setEditDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && saveEdit()}
            />
            <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn--ghost" onClick={() => setEditingTask(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn--primary" disabled={!editDraft.trim()} onClick={saveEdit}>
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

interface SectionProps {
  label: string
  tasks: Task[]
  onToggle: (task: Task) => void
  onDelete: (task: Task) => void
  onEdit: (task: Task) => void
}

function TaskSection({ label, tasks, onToggle, onDelete, onEdit }: SectionProps): JSX.Element | null {
  if (tasks.length === 0) return null
  return (
    <section className="dagogo__section">
      <div className="dagogo__section-head">
        <span className="dagogo__section-label">{label}</span>
        <span className="dagogo__rule" />
        <span className="dagogo__section-count">{tasks.length}</span>
      </div>
      <div className="dagogo__card">
        {tasks.map((task, i) => (
          <div key={task.id} className={`dagogo__row${i > 0 ? ' dagogo__row--divided' : ''}`}>
            <button
              type="button"
              className={`dagogo__check${task.completedAt ? ' dagogo__check--done' : ''}`}
              aria-label={task.completedAt ? `Uncheck ${task.title}` : `Check off ${task.title}`}
              onClick={() => onToggle(task)}
            >
              {task.completedAt ? '✓' : ''}
            </button>
            <div className="dagogo__text">
              <div className={`dagogo__title${task.completedAt ? ' dagogo__title--done' : ''}`}>{task.title}</div>
              <div className="dagogo__meta">{formatTaskTimes(task.createdAt, task.completedAt)}</div>
            </div>
            <div className="dagogo__actions">
              <button type="button" className="btn btn--ghost" onClick={() => onEdit(task)}>
                Edit
              </button>
              <button type="button" className="btn btn--ghost dagogo__del" onClick={() => onDelete(task)}>
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
