import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import type { AppApi } from '@airship/contract'
import { LANG_LABEL, LANG_MODE_LABEL, LANG_MODES, THEME_LABEL, THEME_ORDER, useAppAutotest, useDict, useLang, useTheme, type LangMode, type ThemeMode } from '@airship/sdk'
import { Icon } from '@iconify/react'
import { version as appVersion } from './package.json'
import './icons.ts'
import { STR, speak, type Msg } from './lang.ts'
import { ConnectionCard } from './ConnectionCard.tsx'
import { ObjectsView } from './ObjectsView.tsx'
import { PreviewPane } from './PreviewPane.tsx'
import { SourceMenu } from './SourceMenu.tsx'
import {
  loadCurrent,
  loadSources,
  parseSource,
  saveCurrent,
  saveSources,
  type Source,
  type SourceInput
} from './connection.ts'
import {
  COPY_SOURCE_LIMIT,
  contentTypeOf,
  copyTooBigText,
  joinKey,
  validateBucketName,
  validateDirName,
  validateRename
} from './display.ts'
import type { BucketRow, ObjectPage, ObjectRow } from './backendStore.ts'
import './airship-s3.css'

/**
 * S3 — the object-storage console.
 *
 * Three columns: buckets on the left, the objects of the current level in the middle,
 * details and preview of the selected object on the right. A top bar across the window:
 * which source is current, connection settings, refresh, upload, new bucket, and the
 * 「Settings」 entry (language / theme / version, OS-070~072).
 *
 * Neither network nor disk lives in this window: every endpoint exchange is one
 * `backend.invoke` handed to the backend process that ships with the package (the five
 * connection fields travel with each payload — the backend keeps no session). This used
 * to connect to endpoints from the window via a `net` declaration; the whole family moved
 * on 2026-11-24 — and the two transport sources (picked in a dialog, dropped by drag)
 * merged into one there: both become a local path.
 *
 * Drag-and-release and the 「Upload」 button take the same road: the landing spot is the
 * current level (criteria OS-041~045 in `specs/airship-s3.md`). The drop listeners hang on
 * the window rather than one column, because if the drop is not caught, Electron navigates
 * to the file itself — and the whole UI disappears. The File object is only used to obtain
 * a local path (`api.files.pathFor`, never the bridge); the backend reads the bytes itself
 * at that path.
 *
 * The connection card and the rename modal are both centered modals (over the three
 * columns): spreading those five fields under the bar would push all three columns down,
 * and filling in a connection is a "change settings" kind of action that should be kept
 * apart from the object table in front of you. Renaming used to be an inline bar under the
 * top bar — too far from the row you clicked — replaced on 2026-11-20, per field
 * observation, by a modal of the same shape (OS-046~051).
 *
 * One machine can hold several sources (a self-hosted RustFS, a cloud OSS, ...): the
 * sources line up in the top bar — sources first, 「Add source」 last; a click switches
 * endpoints. 「Connection settings」 edits and deletes exactly the current one.
 *
 * The wording is part of the contract (see `specs/airship-s3.md`): which sentence belongs
 * to which state is hard-coded here, and the tests compare sentence by sentence — changing
 * a sentence equals changing the contract. The `error` thrown back by the backend is
 * already the plain human sentence to read; it goes straight to the screen with no second
 * pass of translation.
 *
 * UI wording goes through `lang.ts` and the SDK's language machinery, so switching the
 * language re-paints every sentence on screen — including messages held in state: those are
 * stored as {key, vars} (dictionary) or {raw} (a backend or local-validator sentence,
 * shown verbatim), never as finished text.
 */
/** This app draws its own language switcher (shown inside the settings view); the words are the SDK's shared vocabulary (LA-002) */
function LangSwitch({ className = 'select', id }: { className?: string; id?: string }) {
  const { mode, lang, setMode } = useLang()
  return (
    <select
      className={className}
      id={id}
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

export default function S3App({ api }: { api: AppApi }): JSX.Element {
  const { mode: themeMode, resolved, setMode: setThemeMode } = useTheme()
  const { lang, t } = useDict(STR)
  const [sources, setSources] = useState<Source[]>([])
  const [current, setCurrent] = useState<Source | null>(null)
  const [buckets, setBuckets] = useState<BucketRow[]>([])
  const [bucket, setBucket] = useState<string | null>(null)
  const [prefix, setPrefix] = useState('')
  const [rows, setRows] = useState<ObjectRow[]>([])
  const [token, setToken] = useState<string | null>(null)
  /** Which batch of this level we are on (0-based, only for whether 「Previous page」 is pressable); every NextContinuationToken along the way piles up below */
  const [pageIndex, setPageIndex] = useState(0)
  const tokens = useRef<string[]>([])
  const [selected, setSelected] = useState<ObjectRow | null>(null)
  const [busy, setBusy] = useState<Msg | null>(null)
  const [error, setError] = useState<Msg | null>(null)
  const [note, setNote] = useState<Msg | null>(null)
  /** The connection card: whether it is open, and which source this round edits (null = adding) */
  const [editing, setEditing] = useState(false)
  const [editTarget, setEditTarget] = useState<Source | null>(null)
  /** The panel of the source button in the top bar */
  const [menu, setMenu] = useState(false)
  /** The in-app settings view: language, theme, version (OS-070~072) */
  const [settingsOpen, setSettingsOpen] = useState(false)
  /** The inline bar under the top bar: whether it is open, and whether it creates a bucket or a directory */
  const [creating, setCreating] = useState(false)
  const [newKind, setNewKind] = useState<'bucket' | 'dir'>('bucket')
  const [newName, setNewName] = useState('')
  /** The rename modal: which row this round edits (null = not open), and the new name in the field */
  const [renaming, setRenaming] = useState<ObjectRow | null>(null)
  const [renameName, setRenameName] = useState('')
  /** The landing-spot sentence shown while a dragged file hovers in the window before release; null means not dragging */
  const [dropHint, setDropHint] = useState<Msg | null>(null)

  /**
   * Transfers in flight: job → settlement.
   * The backend answers upload/download first and works after; the outcome only arrives
   * via backend:event. If the backend process dies mid-way (backend:exited), failures are
   * settled here too — no spinner left turning forever.
   */
  const jobSeq = useRef(0)
  const jobs = useRef(new Map<string, (outcome: { ok: boolean; message?: string }) => void>())

  useEffect(() => {
    return api.on((ev) => {
      if (ev.kind === 'backend:exited') {
        for (const settle of [...jobs.current.values()]) settle({ ok: false, message: 'The backend process exited mid-flight; transfers under way did not finish' })
        jobs.current.clear()
        return
      }
      if (ev.kind !== 'backend:event') return
      const p = (ev.payload ?? {}) as {
        job?: string
        name?: string
        done?: number
        total?: number
        message?: string
      }
      const settle = p.job === undefined ? undefined : jobs.current.get(p.job)
      if (!settle) return
      switch (ev.method) {
        case 'upload:part':
          if (p.total !== undefined && p.total > 1) setBusy({ key: 'busy.uploadParts', vars: { name: p.name, done: p.done, total: p.total } })
          return
        case 'upload:done':
        case 'download:done':
          settle({ ok: true })
          return
        case 'upload:error':
        case 'download:error':
          settle({ ok: false, message: p.message ?? 'Transfer failed' })
      }
    })
  }, [api])

  /** Hand a long job to the backend: the acknowledgment comes first (a failed acknowledgment = an immediate throw); the outcome waits in an event */
  function askJob(method: 'upload' | 'download', payload: Record<string, unknown>): Promise<void> {
    const job = `j${(jobSeq.current += 1)}`
    return new Promise<void>((resolve, reject) => {
      jobs.current.set(job, (outcome) => {
        jobs.current.delete(job)
        if (outcome.ok) resolve()
        else reject(new Error(outcome.message ?? 'Transfer failed'))
      })
      api.backend
        .invoke(method, { ...payload, job })
        .catch((e: unknown) => {
          jobs.current.delete(job)
          reject(e)
        })
    })
  }

  /** A held sentence rendered now, in the language held now: dictionary slot through the table, foreign sentence through `speak` */
  function say(m: Msg): string {
    return 'key' in m ? t(m.key, m.vars) : speak(lang, m.raw)
  }

  /** Anything landing here should already be the sentence to read aloud (the backend's errorText family) — straight to the screen */
  function why(e: unknown): string {
    return e instanceof Error ? e.message : String(e)
  }

  /** List buckets: after switching endpoint, switching source, refreshing, or creating — all through here */
  const refreshBuckets = useCallback(
    async (next: Source | null): Promise<BucketRow[]> => {
      if (!next) return []
      setBusy({ key: 'busy.listingBuckets' })
      setError(null)
      try {
        const list = await api.backend.invoke<BucketRow[]>('listBuckets', { conn: next })
        setBuckets(list)
        return list
      } catch (e) {
        setError({ raw: why(e) })
        setBuckets([])
        return []
      } finally {
        setBusy(null)
      }
    },
    [api]
  )

  /** Whether the level listing is running; the spinner over the table appears only after 200ms — on a fast network the data is back before it ever flickers */
  const [listing, setListing] = useState(false)
  const showLoading = useDelayedActive(listing, 200)

  /** Open batch `index` of one level: draw exactly the rows the endpoint returns, no stitching (criteria OS-059~061).
   * The endpoint's token only pages forward; every NextContinuationToken along the way is kept in `tokens`,
   * and "previous page" simply replays the one stored. Switching level or reopening starts at batch 0, and `tokens` is cleared with it.
   * Returns the batch, because the autotest credentials and the delete-directory path need it */
  const openObjects = useCallback(
    async (target: string, at: string, index: number): Promise<ObjectPage | null> => {
      if (!current) return null
      setBusy({ key: 'busy.listingObjects' })
      setListing(true)
      setError(null)
      try {
        const page = await api.backend.invoke<ObjectPage>('listObjects', {
          conn: current,
          bucket: target,
          prefix: at,
          token: index === 0 ? undefined : tokens.current[index - 1]
        })
        tokens.current = tokens.current.slice(0, index)
        if (page.nextToken !== null) tokens.current[index] = page.nextToken
        setRows(page.rows)
        setToken(page.nextToken)
        setPageIndex(index)
        return page
      } catch (e) {
        setError({ raw: why(e) })
        setRows([])
        return null
      } finally {
        setBusy(null)
        setListing(false)
      }
    },
    [api, current]
  )

  /** Refresh while staying on the current batch: after deleting one object or finishing a batch, the person should not be bounced back to batch 0 */
  const reloadPage = useCallback(
    () => (bucket === null ? Promise.resolve(null) : openObjects(bucket, prefix, pageIndex)),
    [bucket, prefix, pageIndex, openObjects]
  )

  // Startup: with sources in settings, connect straight to the last one used; with none, lay out the connection card
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const stored = await loadSources(api)
      const wanted = await loadCurrent(api)
      if (cancelled) return
      if (stored.length === 0) {
        setEditing(true)
        return
      }
      setSources(stored)
      const chosen = stored.find((s) => s.name === wanted) ?? stored[0]!
      setCurrent(chosen)
      await refreshBuckets(chosen)
    })()
    return () => {
      cancelled = true
    }
    // refreshBuckets is new every render (api is in its deps), and the mount effect runs once — the dependency table of an effect was always this shape
  }, [api, refreshBuckets])

  /**
   * The screenshot-mode credential: given a local path, upload it into the current level
   * and let the list show the result.
   *
   * `useAppAutotest` registers its handler only once, at mount, so the closure would be
   * frozen at the first frame — the first frame has no source yet, hence every call reads
   * the live values out of `live`.
   */
  const live = useRef({ current, bucket, buckets, prefix, editing, renaming, openObjects, reloadPage })
  live.current = { current, bucket, buckets, prefix, editing, renaming, openObjects, reloadPage }
  useAppAutotest(
    'airship-s3',
    async (path) => {
      // The main process pushes the event as soon as "the component mounted its listener", and at that moment the first bucket listing is often still in flight;
      // jumping the gun yields one red line "This endpoint has no buckets yet". Wait for the listing to finish — do not guess the timing.
      let now = live.current
      for (let i = 0; i < 100 && (!now.current || now.buckets.length === 0); i += 1) {
        await new Promise((r) => setTimeout(r, 50))
        now = live.current
      }
      const target = now.bucket ?? now.buckets[0]?.name ?? ''
      if (!now.current || target === '') throw new Error('This endpoint has no buckets yet')
      setBucket(target)
      setPrefix('')
      const name = baseName(path)
      await askJob('upload', {
        conn: now.current,
        bucket: target,
        key: joinKey('', name),
        path,
        name,
        contentType: contentTypeOf(name)
      })
      const page = await now.openObjects(target, '', 0)
      const hit = page?.rows.find((r) => r.kind === 'object' && r.key === name)
      if (hit) setSelected(hit)
      setNote({ key: 'note.uploadedOne', vars: { name } })
    },
    (message) => setError({ raw: message })
  )

  /**
   * The drag-and-release family: listeners on the window, not on one column.
   *
   * Why the whole thing must be caught: for an uncaught file drop, Electron's default
   * action is "navigate this window to that file", and the entire UI turns into a document.
   * So even unrecognized cases still swallow the event and do nothing (that is the state
   * while the connection card is open — OS-044).
   *
   * The listeners mount once, so the closure is frozen at the first frame — no source and
   * no bucket yet at that moment, hence the landing spot always reads the live values out of `live`.
   */
  useEffect(() => {
    /** While hovering, the only thing you can ask is "does this drag carry files" (browsers hand over `files` only at release) */
    const dragsFiles = (dt: DataTransfer | null): dt is DataTransfer =>
      dt !== null && Array.from(dt.types).includes('Files')
    /** The landing sentence for the hover bar; null when there is nothing to upload into (also when a modal is open — nothing dropped behind it would be seen). Held as {key, vars} so a language switch re-paints it */
    function landing(): Msg | null {
      const now = live.current
      if (now.editing || now.renaming !== null || now.current === null || now.bucket === null) return null
      return now.prefix === ''
        ? { key: 'drop.hintRoot', vars: { bucket: now.bucket } }
        : { key: 'drop.hintAt', vars: { bucket: now.bucket, prefix: now.prefix } }
    }
    function onDragOver(e: DragEvent): void {
      const dt = e.dataTransfer
      if (!dragsFiles(dt)) return
      // Without preventing dragover, Chromium refuses to accept a drop here and the drop event never fires
      e.preventDefault()
      dt.dropEffect = 'copy'
      setDropHint(landing())
    }
    function onDragLeave(e: DragEvent): void {
      // Only an empty relatedTarget means the pointer truly left the window; moving between children fires dragleave→dragover in pairs — do not flicker along
      if (e.relatedTarget === null) setDropHint(null)
    }
    function onDrop(e: DragEvent): void {
      const dt = e.dataTransfer
      if (dt === null) return
      const files = Array.from(dt.files)
      // The batch handed over at release is the payload; a piece of text or a link uploads nothing, and does not decide for the window either
      if (files.length === 0) return
      e.preventDefault()
      setDropHint(null)
      void putDropped(files)
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [])

  /** The connection card pressed 「Connect」 or 「Save」: adding appends a source and switches to it; editing replaces the current entry */
  async function submitCard(input: SourceInput): Promise<void> {
    const taken = sources.filter((s) => s.name !== editTarget?.name).map((s) => s.name)
    const parsed = parseSource(input, taken)
    if (!parsed.ok) {
      setError({ raw: parsed.reason })
      return
    }
    const next = parsed.source
    const list = sources.some((s) => s.name === editTarget?.name)
      ? sources.map((s) => (s.name === editTarget?.name ? next : s))
      : [...sources, next]

    setSources(list)
    setError(null)
    setNote(null)
    setEditing(false)
    setEditTarget(null)
    setBucket(null)
    setPrefix('')
    setRows([])
    setSelected(null)
    setCurrent(next)
    await saveSources(api, list)
    await saveCurrent(api, next.name)
    await refreshBuckets(next)
  }

  /** Switch to another source in the row: buckets, path, preview — everything follows the endpoint */
  async function pickSource(name: string): Promise<void> {
    const next = sources.find((s) => s.name === name)
    if (!next) return
    setEditing(false)
    setError(null)
    setNote(null)
    setBucket(null)
    setPrefix('')
    setRows([])
    setSelected(null)
    setCurrent(next)
    await saveCurrent(api, next.name)
    await refreshBuckets(next)
  }

  /** Delete a source (pressed from the connection card): the key stored on this machine goes with it, so ask first */
  async function removeSource(name: string): Promise<void> {
    if (!window.confirm(t('confirm.removeSource', { name }))) return
    const rest = sources.filter((s) => s.name !== name)
    setSources(rest)
    setError(null)
    setNote({ key: 'note.removedSource', vars: { name } })
    await saveSources(api, rest)
    if (current?.name !== name) {
      // Not the current one being deleted: fold the card, and the top bar row loses one chip
      setEditing(false)
      return
    }
    const next = rest[0] ?? null
    setCurrent(next)
    setBucket(null)
    setPrefix('')
    setRows([])
    setSelected(null)
    setEditTarget(null)
    if (next) {
      await saveCurrent(api, next.name)
      setEditing(false)
      await refreshBuckets(next)
      return
    }
    // None left: this card turns into its "Add source" shape so the next one can be filled right in
    await saveCurrent(api, '')
    setEditing(true)
  }

  function enterBucket(name: string): void {
    setBucket(name)
    setPrefix('')
    setSelected(null)
    void openObjects(name, '', 0)
  }

  function enterPrefix(key: string): void {
    setPrefix(key)
    setSelected(null)
    void openObjects(bucket ?? '', key, 0)
  }

  /** Breadcrumb: index -1 returns to the bucket root, anything else returns to that segment */
  function goCrumb(index: number): void {
    const at = index < 0 ? '' : trail.slice(0, index + 1).map((s) => `${s}/`).join('')
    setPrefix(at)
    setSelected(null)
    void openObjects(bucket ?? '', at, 0)
  }

  /** Switch batch: whole-batch replacement; the endpoint only tokens forward, backward walks on the tokens stored along the way */
  function gotoPage(index: number): void {
    if (bucket === null) return
    void openObjects(bucket, prefix, index)
  }

  /**
   * Upload a batch of local files into one level.
   *
   * What 「Upload」 picked and what was dropped both take this road: convert to local paths
   * first, then hand the backend one file at a time. The landing spot is the level on screen
   * at the moment of the press, and the receipt says the same thing (book OS-012 and OS-042
   * compare the same sentence).
   */
  async function putAll(
    target: { conn: Source; bucket: string; at: string },
    items: Array<{ name: string; path: string; dropped?: boolean }>
  ): Promise<void> {
    setBusy({ key: 'busy.uploadingMany', vars: { count: items.length } })
    setError(null)
    try {
      for (const it of items) {
        await askJob('upload', {
          conn: target.conn,
          bucket: target.bucket,
          key: joinKey(target.at, it.name),
          path: it.path,
          name: it.name,
          contentType: contentTypeOf(it.name),
          dropped: it.dropped ?? false
        })
      }
      setNote({ key: 'note.uploadedMany', vars: { count: items.length } })
      // When entering from the window listener, the closures on this chain are frozen at the first frame — no source yet, so those first frames
      // would return outright and the list would stay frozen in its pre-drop shape. Read the live values.
      await live.current.reloadPage()
    } catch (e) {
      setError({ raw: why(e) })
    } finally {
      setBusy(null)
    }
  }

  async function upload(): Promise<void> {
    if (!current || bucket === null) return
    const picked = await api.dialog.openFiles({ title: t('dlg.uploadTitle'), multiple: true })
    if (!picked || picked.length === 0) return
    await putAll(
      { conn: current, bucket, at: prefix },
      picked.map((path) => ({ name: baseName(path), path }))
    )
  }

  /**
   * The drag-and-release moment.
   *
   * Without a bucket selected, name the missing step; while the connection card or the rename
   * modal is open, do nothing at all — the user is waiting to fill something in front of them,
   * and dropping behind it would be invisible (book OS-043 and OS-044). Items whose local
   * path cannot be resolved (the folder kind) are still handed over: the backend cannot read
   * them on its disk, and the receipt is that "could not be read; nothing was uploaded"
   * sentence (criterion OS-045).
   */
  async function putDropped(files: File[]): Promise<void> {
    const now = live.current
    if (files.length === 0 || now.editing || now.renaming !== null) return
    if (now.current === null || now.bucket === null) {
      setError({ key: 'err.needBucket' })
      return
    }
    await putAll(
      { conn: now.current, bucket: now.bucket, at: now.prefix },
      files.map((file) => ({ name: file.name, path: api.files.pathFor(file), dropped: true }))
    )
  }

  async function download(row: ObjectRow): Promise<void> {
    if (!current || bucket === null) return
    const dest = await api.dialog.saveFile({ title: t('dlg.saveTo'), defaultPath: row.label })
    if (!dest) return
    setBusy({ key: 'busy.downloading', vars: { name: row.label } })
    setError(null)
    try {
      await askJob('download', { conn: current, bucket, key: row.key, destPath: dest, name: row.label })
      setNote({ key: 'note.downloaded', vars: { name: row.label } })
    } catch (e) {
      setError({ raw: why(e) })
    } finally {
      setBusy(null)
    }
  }

  async function copyLink(row: ObjectRow): Promise<void> {
    if (!current || bucket === null) return
    setError(null)
    try {
      const url = await api.backend.invoke<string>('presignGet', { conn: current, bucket, key: row.key })
      await navigator.clipboard?.writeText(url)
      setNote({ key: 'note.linkCopied' })
    } catch (e) {
      setError({ raw: why(e) })
    }
  }

  async function remove(row: ObjectRow): Promise<void> {
    if (!current || bucket === null) return
    if (!window.confirm(t('confirm.deleteObject', { name: row.label }))) return
    setError(null)
    try {
      await api.backend.invoke('deleteObject', { conn: current, bucket, key: row.key })
      if (selected?.key === row.key) setSelected(null)
      setNote({ key: 'note.deleted', vars: { name: row.label } })
      await reloadPage()
    } catch (e) {
      setError({ raw: why(e) })
    }
  }

  /**
   * The rename button at the row's end: opens the centered rename modal with the field
   * pre-filled with the current name.
   *
   * It used to be the inline bar under the top bar — too far from the clicked row — replaced
   * on 2026-11-20, per field observation, by a modal (OS-046~051). Objects over the limit are
   * refused before the modal even opens (criterion OS-049): that job would take the whole
   * multipart-copy machinery, which this app does not take — and making someone type a name
   * only to be refused afterwards is worse.
   */
  function startRename(row: ObjectRow): void {
    setError(null)
    if (row.size > COPY_SOURCE_LIMIT) {
      setError({ raw: copyTooBigText(row.size) })
      return
    }
    setRenaming(row)
    setRenameName(row.label)
  }

  function closeRename(): void {
    setRenaming(null)
    setRenameName('')
  }

  /**
   * Rename = server-side copy to the new key, then delete the old one — S3 has no rename
   * operation, and this is the only combination with an API (OS-046).
   *
   * Directories and buckets are not offered it: there is no whole-directory rename API for a
   * non-empty directory, and moving only the zero-byte marker would leave the objects under
   * the old prefix — more deceptive than doing nothing; buckets have no "rename" operation at
   * all (OS-050). Duplicates and malformed shapes are judged locally first — CopyObject does
   * not refuse an existing target, it simply overwrites.
   */
  async function submitRename(): Promise<void> {
    if (!current || bucket === null || renaming === null) return
    const row = renaming
    // The duplicate check compares against the object rows already listed in this level (excluding itself)
    const siblings = rows.filter((r) => r.kind === 'object' && r.key !== row.key).map((r) => r.label)
    const bad = validateRename(renameName, row.label, siblings)
    if (bad !== '') {
      setError({ raw: bad })
      return
    }
    const name = renameName
    const oldLabel = row.label
    setError(null)
    closeRename()
    setBusy({ key: 'busy.renaming', vars: { name: oldLabel } })
    try {
      const newKey = joinKey(prefix, name)
      await api.backend.invoke('copyObject', { conn: current, bucket, sourceKey: row.key, destKey: newKey })
      await api.backend.invoke('deleteObject', { conn: current, bucket, key: row.key })
      if (selected?.key === row.key) setSelected(null)
      setNote({ key: 'note.renamed', vars: { from: oldLabel, to: name } })
      await reloadPage()
    } catch (e) {
      setError({ raw: why(e) })
    } finally {
      setBusy(null)
    }
  }

  async function submitNewBucket(): Promise<void> {
    if (!current) return
    const bad = validateBucketName(newName)
    if (bad !== '') {
      setError({ raw: bad })
      return
    }
    setError(null)
    setCreating(false)
    try {
      await api.backend.invoke('createBucket', { conn: current, bucket: newName })
      setNewName('')
      setNote({ key: 'note.bucketCreated', vars: { name: newName } })
      await refreshBuckets(current)
    } catch (e) {
      setError({ raw: why(e) })
    }
  }

  /** Create directory = store a zero-byte object ending in `/`; only then does the empty slot hold a row in the list */
  async function submitNewDir(): Promise<void> {
    if (!current || bucket === null) return
    // The duplicate check compares against the directory rows already listed in this level (the endpoint side has no "directory exists" refusal)
    const siblings = rows.filter((r) => r.kind === 'prefix').map((r) => r.label.replace(/\/$/, ''))
    const bad = validateDirName(newName, siblings)
    if (bad !== '') {
      setError({ raw: bad })
      return
    }
    const name = newName
    setError(null)
    setCreating(false)
    try {
      await api.backend.invoke('putDirMarker', { conn: current, bucket, key: joinKey(prefix, `${name}/`) })
      setNewName('')
      setNote({ key: 'note.dirCreated', vars: { name } })
      await reloadPage()
    } catch (e) {
      setError({ raw: why(e) })
    }
  }

  /**
   * Deleting a directory row = removing only that directory marker.
   *
   * Ask the endpoint first whether a marker exists: a row synthesized from objects (e.g.
   * `logs/` when only `logs/x.txt` exists) has no marker to delete, and then nothing may be
   * said or done — otherwise the user believes the slot's contents are gone. After deleting,
   * which sentence to read is decided by "is the row still there": rows with objects inside
   * stay, because of the roll-up.
   */
  async function removeDir(row: ObjectRow): Promise<void> {
    if (!current || bucket === null) return
    const name = row.label.replace(/\/$/, '')
    setError(null)
    try {
      const marker = await api.backend.invoke<boolean>('dirMarkerExists', { conn: current, bucket, key: row.key })
      if (!marker) {
        setError({ key: 'err.inferredDir', vars: { name } })
        return
      }
      if (!window.confirm(t('confirm.deleteDir', { name }))) return
      await api.backend.invoke('deleteObject', { conn: current, bucket, key: row.key })
      const page = await reloadPage()
      const stillThere = (page?.rows ?? []).some((r) => r.kind === 'prefix' && r.key === row.key)
      setNote(
        stillThere
          ? { key: 'note.markerGone', vars: { name } }
          : { key: 'note.dirDeleted', vars: { name } }
      )
    } catch (e) {
      setError({ raw: why(e) })
    }
  }

  /** That inline bar: bucket and directory share one shape; only one kind can be open at a time */
  function openBar(kind: 'bucket' | 'dir'): void {
    setNewKind(kind)
    setNewName('')
    setError(null)
    setCreating(true)
  }

  /** Whether the connection card may be folded away: with no source at all, folding leaves nothing clickable */
  const cardClosable = editTarget !== null || current !== null
  function closeCard(): void {
    if (cardClosable) setEditing(false)
  }

  const trail = useMemo(() => (prefix === '' ? [] : prefix.replace(/\/$/, '').split('/')), [prefix])

  /** The error sentence as read now: children take the rendered text, so a language switch re-paints it through this render */
  const errorText = error === null ? '' : say(error)

  return (
    <div className={`s3 s3--${resolved}`}>
      <header className="s3__bar">
        <SourceMenu
          sources={sources}
          currentName={current?.name ?? ''}
          open={menu}
          onToggle={() => setMenu((v) => !v)}
          onPick={(name) => {
            setMenu(false)
            void pickSource(name)
          }}
          onAdd={() => {
            setMenu(false)
            setEditTarget(null)
            setEditing(true)
            setError(null)
          }}
        />
        <button
          type="button"
          className="icon-btn"
          title={t('btn.connSettings')}
          aria-label={t('btn.connSettings')}
          onClick={() => {
            setMenu(false)
            setEditTarget(current)
            setEditing(true)
            setError(null)
          }}
          disabled={current === null}
        >
          <Icon icon="lucide:settings" width="16" height="16" aria-hidden="true" />
        </button>
        <button type="button" className="icon-btn" title={t('btn.refresh')} aria-label={t('btn.refresh')} onClick={() => void refreshBuckets(current)} disabled={current === null || busy !== null}>
          <Icon icon="lucide:refresh-cw" width="16" height="16" aria-hidden="true" />
        </button>
        <button type="button" className="icon-btn" title={t('btn.newBucket')} aria-label={t('btn.newBucket')} onClick={() => openBar('bucket')} disabled={current === null || creating}>
          <Icon icon="lucide:archive" width="16" height="16" aria-hidden="true" />
        </button>
        <button type="button" className="icon-btn" title={t('btn.settings')} aria-label={t('btn.settings')} onClick={() => setSettingsOpen(true)}>
          <Icon icon="lucide:sliders-horizontal" width="16" height="16" aria-hidden="true" />
        </button>
        <span className="s3__busy">{busy !== null ? say(busy) : note !== null ? say(note) : ''}</span>
      </header>

      {creating ? (
        <div className="s3__newbucket">
          <label htmlFor={newKind === 'bucket' ? 's3-newbucket' : 's3-newdir'}>
            {newKind === 'bucket' ? t('form.bucketName') : t('form.dirName')}
          </label>
          <input
            className="input"
            id={newKind === 'bucket' ? 's3-newbucket' : 's3-newdir'}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void (newKind === 'bucket' ? submitNewBucket() : submitNewDir())}
            placeholder={newKind === 'bucket' ? 'my-bucket' : 'pics'}
            autoFocus
          />
          <button
            type="button"
            className="icon-btn s3__ibtn--go"
            title={t('btn.create')}
            aria-label={t('btn.create')}
            onClick={() => void (newKind === 'bucket' ? submitNewBucket() : submitNewDir())}
          >
            <Icon icon="lucide:check" width="16" height="16" aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn" title={t('btn.cancel')} aria-label={t('btn.cancel')} onClick={() => setCreating(false)}>
            <Icon icon="lucide:x" width="16" height="16" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {editing ? (
        <div className="s3__modal">
          {/* This outer layer is exactly "outside the card": clicking it means folding away (with no source at all, folding leaves nothing clickable — so it does not fold) */}
          <div className="s3__modal-backdrop" data-test="modal-backdrop" onClick={closeCard} />
          <section
            className="s3__modal-panel"
            role="dialog"
            aria-modal="true"
            aria-label={t('btn.connSettings')}
            onKeyDown={(e) => {
              if (e.key === 'Escape') closeCard()
            }}
          >
            <ConnectionCard
              key={editTarget?.name ?? 'new'}
              current={editTarget}
              error={errorText}
              busy={busy !== null}
              onCancel={cardClosable ? () => setEditing(false) : undefined}
              onRemove={editTarget ? () => void removeSource(editTarget.name) : undefined}
              onSubmit={(i) => void submitCard(i)}
            />
          </section>
        </div>
      ) : null}

      {renaming !== null ? (
        <div className="s3__modal">
          {/* Folded the same way as the connection card: Esc or a click on the outer layer closes it, and this round of editing changes nothing (OS-051) */}
          <div className="s3__modal-backdrop" data-test="rename-backdrop" onClick={closeRename} />
          <section
            className="s3__modal-panel"
            role="dialog"
            aria-modal="true"
            aria-label={t('row.rename')}
            onKeyDown={(e) => {
              if (e.key === 'Escape') closeRename()
            }}
          >
            <div className="s3__card">
              <p className="s3__rename-from">{t('rename.from', { bucket: bucket ?? '', key: renaming.key })}</p>
              <div className="s3__fields">
                <div className="s3__field">
                  <label htmlFor="s3-rename">{t('rename.newName')}</label>
                  <input
                    className="input"
                    id="s3-rename"
                    value={renameName}
                    onChange={(e) => setRenameName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void submitRename()}
                    autoFocus
                  />
                </div>
              </div>
              {error !== null ? <p className="s3__error">{errorText}</p> : null}
              <div className="s3__card-foot">
                <button type="button" className="icon-btn s3__ibtn--go" title={t('btn.apply')} aria-label={t('btn.apply')} disabled={busy !== null} onClick={() => void submitRename()}>
                  <Icon icon="lucide:check" width="16" height="16" aria-hidden="true" />
                </button>
                <button type="button" className="icon-btn" title={t('btn.cancel')} aria-label={t('btn.cancel')} onClick={closeRename}>
                  <Icon icon="lucide:x" width="16" height="16" aria-hidden="true" />
                </button>
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {settingsOpen ? (
        <div className="s3__modal">
          {/* Folds like the other two modals: Esc or a backdrop click takes the view away (OS-070) */}
          <div className="s3__modal-backdrop" data-test="settings-backdrop" onClick={() => setSettingsOpen(false)} />
          <section
            className="s3__modal-panel"
            role="dialog"
            aria-modal="true"
            aria-label={t('btn.settings')}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setSettingsOpen(false)
            }}
          >
            <div className="s3__card s3__settings">
              <p className="s3__card-title">{t('btn.settings')}</p>
              <div className="s3__fields">
                <div className="s3__field">
                  <label htmlFor="s3-set-language">{t('set.language')}</label>
                  <LangSwitch id="s3-set-language" />
                </div>
                <div className="s3__field">
                  <label htmlFor="s3-set-theme">{t('set.theme')}</label>
                  <select
                    className="select"
                    id="s3-set-theme"
                    aria-label={t('set.theme')}
                    title={t('set.theme')}
                    value={themeMode}
                    onChange={(e) => setThemeMode(e.target.value as ThemeMode)}
                  >
                    {THEME_ORDER.map((m) => (
                      <option key={m} value={m}>
                        {THEME_LABEL[m]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {/* The number is read from this app's own package.json at build time — never hand-copied (OS-071) */}
              <p className="s3__settings-version">{t('set.version', { version: appVersion })}</p>
              <div className="s3__card-foot">
                <button
                  type="button"
                  className="icon-btn"
                  title={t('btn.back')}
                  aria-label={t('btn.back')}
                  onClick={() => setSettingsOpen(false)}
                >
                  <Icon icon="lucide:arrow-left" width="16" height="16" aria-hidden="true" />
                </button>
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {error !== null && !editing && renaming === null ? <div className="s3__error">{errorText}</div> : null}

      <div className="s3__body">
        <nav className="s3__buckets">
          <div className="s3__pane-title">{t('pane.buckets')}</div>
          {current !== null && busy === null && error === null && buckets.length === 0 ? (
            <p className="s3__empty">{t('empty.noBuckets')}</p>
          ) : null}
          <ul className="s3__bucket-list">
            {buckets.map((b) => (
              <li key={b.name}>
                <button type="button" className={`s3__bucket${b.name === bucket ? ' s3__bucket--on' : ''}`} data-test={`bucket:${b.name}`} onClick={() => enterBucket(b.name)}>
                  {b.name}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        {bucket === null ? (
          <section className="s3__objects">
            <p className="s3__empty">{t('empty.noBucket')}</p>
          </section>
        ) : (
          <ObjectsView
            bucket={bucket}
            prefix={prefix}
            trail={trail}
            rows={rows}
            pageIndex={pageIndex}
            hasNext={token !== null}
            busy={busy !== null}
            loading={showLoading}
            selectedKey={selected?.key ?? null}
            creating={creating}
            onEnterPrefix={enterPrefix}
            onCrumb={goCrumb}
            onPrev={() => gotoPage(pageIndex - 1)}
            onNext={() => gotoPage(pageIndex + 1)}
            onSelect={(r) => setSelected(r)}
            onDownload={(r) => void download(r)}
            onCopyLink={(r) => void copyLink(r)}
            onRename={(r) => startRename(r)}
            onDelete={(r) => void remove(r)}
            onDeleteDir={(r) => void removeDir(r)}
            onUpload={() => void upload()}
            onNewDir={() => openBar('dir')}
          />
        )}

        <PreviewPane api={api} conn={current} bucket={bucket ?? ''} row={selected} onClose={() => setSelected(null)} />
      </div>

      {/* The landing-spot sentence over the whole window while a dragged file has not been released: it only speaks, it never eats the mouse — the events were listened on the window to begin with */}
      {dropHint !== null ? <div className="s3__dropzone">{say(dropHint)}</div> : null}
    </div>
  )
}

/** The last segment of a local path: Windows uses backslashes, POSIX forward slashes — recognize both */
function baseName(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return i < 0 ? path : path.slice(i + 1)
}

/** active turns true only after ms survive it; if it drops or the page changes midway, it resets at once. On a fast network the spinner never flickers; on a slow one it shows after 200ms */
function useDelayedActive(active: boolean, ms: number): boolean {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!active) {
      setShown(false)
      return
    }
    const timer = setTimeout(() => setShown(true), ms)
    return () => clearTimeout(timer)
  }, [active, ms])
  return shown
}
