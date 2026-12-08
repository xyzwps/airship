import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import {
  LANG_LABEL,
  LANG_MODE_LABEL,
  LANG_MODES,
  THEME_LABEL,
  THEME_ORDER,
  useDict,
  useLang,
  useTheme,
  WindowControls,
  type LangMode,
  type ThemeMode
} from '@airship/sdk'
import { useAppAutotest } from '@airship/sdk'
import { markPerf } from '@airship/sdk'
import {
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  SelectField,
  SettingsGroup,
  SettingsItem,
  SettingsMeta,
  Spinner
} from '@airship/components'
import type { AppApi } from '@airship/contract'
import type { Lang } from '@airship/sdk'
import { renderTrayIcon } from '@airship/sdk'
import { app } from './app'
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
import { phrase, STR } from './lang'
import { createId, DEFAULT_ENCOURAGEMENT, type Task } from './types'
import { version as appVersion } from './package.json'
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
 *
 * UI wording goes through lang.ts and the SDK's language machinery, so switching the language
 * re-paints every sentence on screen — including the flash notices: those are stored as
 * {key, vars} (dictionary), {key, count} (a plural line) or {raw} (a sentence the bundled backend
 * threw, which the DG book pins verbatim and this app translates nowhere), never as finished text.
 */

/** What a notice holds: a dictionary entry (optionally plural) or a backend sentence shown as-is */
type Msg = { key: string; vars?: Record<string, unknown>; count?: number } | { raw: string }

/** This app draws its own language switcher (lives in the settings view); the words are the SDK's shared vocabulary (LA-002) */
function LangSwitch() {
  const { mode, lang, setMode } = useLang()
  return (
    <SelectField
      label={LANG_LABEL[lang]}
      value={mode}
      onChange={(next) => setMode(next as LangMode)}
      options={LANG_MODES.map((m) => ({ value: m, label: LANG_MODE_LABEL[lang][m] }))}
    />
  )
}

export default function DagogoApp({ api }: { api: AppApi }): JSX.Element {
  const { mode: themeMode, resolved, setMode: setThemeMode } = useTheme()
  const { lang, t, tn } = useDict(STR)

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
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Msg | null>(null)

  const tasksRef = useRef<Task[]>([])
  const saveErrorShown = useRef(false)
  /** Tray wording is translated at push time; a ref keeps syncTray out of the render-scope deps loop */
  const langRef = useRef(lang)
  langRef.current = lang

  const flash = useCallback((m: Msg) => {
    setNotice(m)
    setTimeout(() => setNotice(null), 2600)
  }, [])

  function say(m: Msg): string {
    if ('raw' in m) return m.raw
    return m.count !== undefined ? tn(m.key, m.count, m.vars) : t(m.key, m.vars)
  }

  /* ---------- Tray: the stand-in for the Android widget ---------- */

  const syncTray = useCallback(
    (list: Task[]) => {
      const doneToday = list.filter((t) => t.completedAt && isToday(t.completedAt)).length
      void renderTrayIcon(String(doneToday), { done: doneToday > 0 })
        .then((iconDataUrl) =>
          api.tray.set({
            tooltip: phrase(langRef.current, 'tray.tip', { done: doneToday, total: list.length }),
            iconDataUrl,
            focusOnClick: true
          })
        )
        .catch(() => undefined)
    },
    [api]
  )

  /* A language switch re-pushes the tooltip; before hydration there is no loaded list to speak from */
  useEffect(() => {
    if (hydrated) syncTray(tasksRef.current)
  }, [lang, hydrated, syncTray])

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
        flash({ key: 'flash.saveFailed' })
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
    if (!window.confirm(t('confirm.delete', { title: task.title }))) return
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
      const name = await exportToFile(api, tasksRef.current, {
        title: t('dlg.export'),
        filterName: t('filter.json')
      })
      if (name) flash({ key: 'flash.exported', vars: { name } })
    } catch (err) {
      flash(err instanceof Error ? { raw: err.message } : { key: 'flash.exportFailed' })
    } finally {
      setBusy(false)
    }
  }

  const runImport = async () => {
    setBusy(true)
    try {
      const imported = await importFromFile(api, { title: t('dlg.import'), filterName: t('filter.json') })
      if (!imported) return
      // Import appends instead of overwriting; id clashes were already re-stamped during normalization
      commit([...imported, ...tasksRef.current])
      flash({ key: 'flash.imported', count: imported.length })
    } catch (err) {
      flash(err instanceof Error ? { raw: err.message } : { key: 'flash.importFailed' })
    } finally {
      setBusy(false)
    }
  }

  const runPickBackground = async () => {
    setBusy(true)
    try {
      const fileName = await pickBackground(api, { title: t('dlg.background'), filterName: t('filter.images') })
      if (!fileName) return
      const previous = background
      setBackground(fileName)
      void api.settings.set('prefs', { encouragement, background: fileName })
      if (previous) void deleteBackground(api, previous)
    } catch (err) {
      flash(err instanceof Error ? { raw: err.message } : { key: 'flash.bgFailed' })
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
    (message: string) => setNotice({ raw: message })
  )

  /* ---------- Render ---------- */

  const pending = tasks.filter((t) => t.completedAt === null)
  const done = tasks.filter((t) => t.completedAt !== null)
  const doneToday = done.filter((t) => t.completedAt && isToday(t.completedAt)).length

  return (
    <div className="dagogo" data-mode={resolved}>
      {bgUrl && <div className="dagogo__bg" style={{ backgroundImage: `url("${bgUrl}")` }} />}

      {/* Dago draws the whole strip itself (SH-037): the host title bar is not mounted at all. */}
      <header className="dagogo__bar">
        <img src="./icon.png" alt="" className="dagogo__glyph" />
        <span className="dagogo__brand">{app.name}</span>
        <div className="dagogo__bar-controls">
          <WindowControls />
        </div>
      </header>

      <div className="dagogo__scroll">
        <div className="dagogo__inner">
          <header className="dagogo__head">
            <div>
              <div className="dagogo__date">{formatHeaderDate(lang)}</div>
              {editingEncouragement ? (
                <div className="row" style={{ marginTop: 6 }}>
                  <Input
                    className="dagogo__enc-input"
                    value={encouragementDraft}
                    autoFocus
                    onChange={(e) => setEncouragementDraft(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && saveEncouragement()}
                  />
                  <Button type="button" onClick={saveEncouragement}>
                    {t('btn.save')}
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setEditingEncouragement(false)}>
                    {t('btn.cancel')}
                  </Button>
                </div>
              ) : (
                <button
                  type="button"
                  className="dagogo__enc"
                  title={t('enc.title')}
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
              <span className="dagogo__count">{t('head.count', { done: doneToday, total: tasks.length })}</span>
              <Button
                type="button"
                variant="ghost"
                aria-label={t('btn.settings')}
                onClick={() => setSettingsOpen((v) => !v)}
              >
                {t('btn.settings')}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setPanelOpen((v) => !v)}>
                {panelOpen ? t('btn.hide') : t('btn.data')}
              </Button>
            </div>
          </header>

          {settingsOpen && (
            <div className="dagogo__settings-view">
              <SettingsGroup className="dagogo__settings">
                <SettingsItem title={t('set.language')} description={t('set.languageHint')}>
                  <LangSwitch />
                </SettingsItem>
                <SettingsItem title={t('set.theme')} description={t('set.themeHint')}>
                  <SelectField
                    label={t('set.theme')}
                    value={themeMode}
                    onChange={(next) => setThemeMode(next as ThemeMode)}
                    options={THEME_ORDER.map((m) => ({ value: m, label: THEME_LABEL[lang][m] }))}
                  />
                </SettingsItem>
                <SettingsMeta>{t('set.version', { version: appVersion })}</SettingsMeta>
              </SettingsGroup>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={t('btn.back')}
                  onClick={() => setSettingsOpen(false)}
                >
                  {t('btn.back')}
                </Button>
              </div>
            </div>
          )}

          {!settingsOpen && panelOpen && (
            <Card className="dagogo__panel">
              <div className="row row--wrap">
                <Button type="button" variant="outline" disabled={busy} onClick={() => void runExport()}>
                  {t('btn.export')}
                </Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => void runImport()}>
                  {t('btn.import')}
                </Button>
                <span className="spacer" />
                <Button type="button" variant="outline" disabled={busy} onClick={() => void runPickBackground()}>
                  {t('btn.bgChange')}
                </Button>
                {background && (
                  <Button type="button" variant="ghost" onClick={() => void runClearBackground()}>
                    {t('btn.bgRemove')}
                  </Button>
                )}
              </div>
              <p className="hint" style={{ margin: '8px 0 0' }}>
                {t('panel.hint')}
              </p>
            </Card>
          )}

          {notice && <div className="dagogo__notice">{say(notice)}</div>}
          {loadError && <div className="dagogo__notice dagogo__notice--bad">{t('err.loadFailed', { msg: loadError })}</div>}

          {!settingsOpen && (
            <>
              <div className="dagogo__add row">
                <Input
                  className="dagogo__add-input"
                  placeholder={t('add.placeholder')}
                  value={draft}
                  disabled={!hydrated}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
                />
                <Button type="button" disabled={!hydrated || !draft.trim()} onClick={handleAdd}>
                  {t('btn.add')}
                </Button>
              </div>

              {!hydrated ? (
                <div className="placeholder">
                  <Spinner label={t('load.hint')} />
                </div>
              ) : tasks.length === 0 ? (
                <div className="dagogo__empty">{t('empty.hint')}</div>
              ) : (
                <div className="dagogo__lists">
                  <TaskSection
                    lang={lang}
                    label={t('section.todo')}
                    tasks={pending}
                    onToggle={handleToggle}
                    onDelete={handleDelete}
                    onEdit={(t) => {
                      setEditingTask(t)
                      setEditDraft(t.title)
                    }}
                  />
                  <TaskSection
                    lang={lang}
                    label={t('section.done')}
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
            </>
          )}
        </div>
      </div>

      {/* Edit dialog: outside click / Escape / Cancel all mean "drop the edit", the old overlay's semantics */}
      <Dialog open={editingTask !== null} onOpenChange={(open) => !open && setEditingTask(null)}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{t('btn.edit')}</DialogTitle>
          </DialogHeader>
          <Input
            style={{ width: '100%' }}
            value={editDraft}
            autoFocus
            onChange={(e) => setEditDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && saveEdit()}
          />
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost">
                {t('btn.cancel')}
              </Button>
            </DialogClose>
            <Button type="button" disabled={!editDraft.trim()} onClick={saveEdit}>
              {t('btn.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

interface SectionProps {
  lang: Lang
  label: string
  tasks: Task[]
  onToggle: (task: Task) => void
  onDelete: (task: Task) => void
  onEdit: (task: Task) => void
}

function TaskSection({ lang, label, tasks, onToggle, onDelete, onEdit }: SectionProps): JSX.Element | null {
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
            <Checkbox
              className="dagogo__check"
              data-test={`check-${task.id}`}
              checked={task.completedAt !== null}
              aria-label={task.completedAt ? phrase(lang, 'row.uncheck', { title: task.title }) : phrase(lang, 'row.check', { title: task.title })}
              onCheckedChange={() => onToggle(task)}
            />
            <div className="dagogo__text">
              <div className={`dagogo__title${task.completedAt ? ' dagogo__title--done' : ''}`}>{task.title}</div>
              <div className="dagogo__meta">{formatTaskTimes(lang, task.createdAt, task.completedAt)}</div>
            </div>
            <div className="dagogo__actions">
              <Button type="button" variant="ghost" onClick={() => onEdit(task)}>
                {phrase(lang, 'btn.edit')}
              </Button>
              <Button type="button" variant="ghost" className="dagogo__del" onClick={() => onDelete(task)}>
                {phrase(lang, 'btn.del')}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
