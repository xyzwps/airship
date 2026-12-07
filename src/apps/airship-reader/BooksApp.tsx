import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { makeBook } from 'foliate-js/view.js'
import { LANG_LABEL, LANG_MODE_LABEL, LANG_MODES, THEME_LABEL, THEME_ORDER, useDict, useLang, useTheme, type Lang, type LangMode, type ThemeMode } from '@airship/sdk'
import { IconButton } from '@airship/sdk'
import { useAppAutotest } from '@airship/sdk'
import { markPerf } from '@airship/sdk'
import {
  Button,
  Card,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  SelectField,
  SettingsGroup,
  SettingsItem,
  SettingsMeta,
  Spinner
} from '@airship/components'
import { version as appVersion } from './package.json'
import type { AppApi } from '@airship/contract'
import {
  addBook,
  coverUrl,
  fileSize,
  loadBooks,
  removeBook,
  setProgress,
  type BookFormat,
  type BookProgress,
  type BookRecord
} from './library'
import { remoteFile } from './remoteFile'
import { ReaderView, type ReaderHandle, type TocItem } from './ReaderView'
import { speak, STR } from './lang'
import './airship-reader.css'

/**
 * Reader — EPUB / MOBI.
 *
 * Two views: the shelf and the reader. Titles, covers and progress all live in the library
 * inside this app's own data directory — the library is read and written by the backend process
 * shipped in the package (`backend.ts`); the renderer only passes intents and gets records and
 * cover URLs back.
 *
 * On import, metadata and cover are read with foliate's makeBook (both EPUB and MOBI support
 * getCover); if that fails we degrade to "file name as title, no cover" instead of failing the import.
 *
 * UI wording goes through lang.ts and the SDK's language machinery, so switching the language
 * re-paints every sentence on screen — including the error strip: sentences are held in state as
 * {raw} (thrown text, ours or the backend's) and translated at display time, never as finished text.
 */

/** One sentence waiting to be painted: a dictionary key, or raw text translated only if lang.ts knows it */
type Msg = { key: string; vars?: Record<string, unknown> } | { raw: string }

const FONT_MIN = 0.8
const FONT_MAX = 1.4

function paperTheme(resolved: 'light' | 'dark'): { ink: string; paper: string } {
  return resolved === 'dark' ? { ink: '#d8d3c8', paper: '#23201b' } : { ink: '#1c1a17', paper: '#f7f2e9' }
}

function labelOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return labelOf(value[0])
  if (value && typeof value === 'object') {
    for (const candidate of Object.values(value as Record<string, unknown>)) {
      if (typeof candidate === 'string') return candidate
    }
  }
  return ''
}

interface ImportedMeta {
  title: string
  author: string
  coverBytes?: Uint8Array
  coverExt?: string
}

async function readMeta(api: AppApi, path: string, size: number, fallbackTitle: string): Promise<ImportedMeta> {
  try {
    const file = remoteFile(api, { path }, size, fallbackTitle)
    const book = (await makeBook(file as never)) as {
      metadata?: { title?: unknown; author?: unknown }
      getCover?(): Promise<Blob | null>
    }
    const meta: ImportedMeta = {
      title: labelOf(book.metadata?.title) || fallbackTitle,
      author: labelOf(book.metadata?.author)
    }
    try {
      const cover = await book.getCover?.()
      if (cover && cover.size > 0) {
        meta.coverBytes = new Uint8Array(await cover.arrayBuffer())
        meta.coverExt = cover.type.includes('png') ? 'png' : cover.type.includes('webp') ? 'webp' : 'jpg'
      }
    } catch {
      /* no cover, fine */
    }
    return meta
  } catch {
    return { title: fallbackTitle, author: '' }
  }
}

/** This app draws its own language switcher; the words are the SDK's shared vocabulary (LA-002). */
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

/** The in-app settings view: a modal panel over the current screen (shelf or reader), so the
 * reader underneath keeps its position — `@airship/components` Dialog, its own close control
 * never drawn (BK-036 leaves through 「Back」 only). Language lives here now — the two headers
 * only carry the entry. */
function SettingsPanel({
  lang,
  t,
  onClose
}: {
  lang: Lang
  t: (key: string, vars?: Record<string, unknown>) => string
  onClose: () => void
}): JSX.Element {
  const { mode, setMode } = useTheme()
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('btn.settings')}</DialogTitle>
        </DialogHeader>
        <SettingsGroup>
          <SettingsItem title={t('settings.language')} description={t('settings.languageHint')}>
            <LangSwitch />
          </SettingsItem>
          <SettingsItem title={t('settings.theme')} description={t('settings.themeHint')}>
            {/* The options are the SDK's shared theme words, in the tier of the language on screen */}
            <SelectField
              label={t('settings.theme')}
              value={mode}
              onChange={(next) => setMode(next as ThemeMode)}
              options={THEME_ORDER.map((m) => ({ value: m, label: THEME_LABEL[lang][m] }))}
            />
          </SettingsItem>
          <SettingsMeta>{t('settings.version', { version: appVersion })}</SettingsMeta>
        </SettingsGroup>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="ghost">
              {t('settings.back')}
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default function BooksApp({ api }: { api: AppApi }): JSX.Element {
  const { resolved } = useTheme()
  const { lang, t } = useDict(STR)
  const theme = useMemo(() => paperTheme(resolved), [resolved])

  const [books, setBooks] = useState<BookRecord[]>([])
  const [covers, setCovers] = useState<Record<string, string | null>>({})
  const [hydrated, setHydrated] = useState(false)
  const [openBook, setOpenBook] = useState<BookRecord | null>(null)
  const [fontScale, setFontScale] = useState(1)
  const [toc, setToc] = useState<TocItem[]>([])
  const [tocOpen, setTocOpen] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<Msg | null>(null)
  const [sectionCount, setSectionCount] = useState(0)
  const [pos, setPos] = useState({ section: 0, fraction: 0 })

  /** What the strip paints: dictionary keys translate now, raw sentences only if our lang.ts knows them */
  function say(m: Msg): string {
    return 'key' in m ? t(m.key, m.vars) : speak(lang, m.raw)
  }

  const readerRef = useRef<ReaderHandle>(null)
  const progressRef = useRef<BookProgress | null>(null)
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  /* ---------- Shelf hydration ---------- */

  const refresh = useCallback(async () => {
    const mine = await loadBooks(api)
    setBooks(mine)
    const map: Record<string, string | null> = {}
    for (const b of mine) map[b.id] = await coverUrl(api, b)
    setCovers(map)
  }, [api])

  useEffect(() => {
    let alive = true
    void api.settings.get<{ fontScale?: number }>('prefs', { fontScale: 1 }).then((p) => {
      if (alive && typeof p.fontScale === 'number') setFontScale(p.fontScale)
    })
    refresh()
      .then(() => alive && setHydrated(true))
      .catch((err: unknown) => {
        if (!alive) return
        setHydrated(true)
        setError({ raw: err instanceof Error ? err.message : String(err) })
      })
    return () => {
      alive = false
    }
  }, [api, refresh])

  /* ---------- Progress: throttled flush ---------- */

  const handleProgress = useCallback(
    (p: BookProgress) => {
      progressRef.current = p
      setPos({ section: p.section ?? 0, fraction: p.fraction ?? 0 })
      if (flushTimer.current) return
      flushTimer.current = setTimeout(() => {
        flushTimer.current = null
        const latest = progressRef.current
        if (!latest || !openBook) return
        void setProgress(api, openBook.id, latest)
        setBooks((prev) => prev.map((b) => (b.id === openBook.id ? { ...b, progress: latest } : b)))
      }, 1500)
    },
    [api, openBook]
  )

  useEffect(() => {
    return () => {
      if (flushTimer.current) clearTimeout(flushTimer.current)
      const latest = progressRef.current
      if (latest && openBook) void setProgress(api, openBook.id, latest)
    }
  }, [api, openBook])

  /* ---------- Import / remove ---------- */

  const importPath = useCallback(
    async (path: string) => {
      const size = await fileSize(api, path)
      if (size === null) throw new Error(`Cannot read file: ${path}`)
      const name = path.split(/[\\/]/).pop() ?? path
      const fallback = name.replace(/\.[a-z0-9]{1,5}$/i, '')
      const ext = (name.split('.').pop() ?? '').toLowerCase()
      const format: BookFormat = ext === 'mobi' ? 'mobi' : 'epub'

      const meta: ImportedMeta = await readMeta(api, path, size, fallback)

      return addBook(api, {
        sourcePath: path,
        format,
        title: meta.title,
        author: meta.author,
        coverBytes: meta.coverBytes,
        coverExt: meta.coverExt
      })
    },
    [api]
  )

  const runImport = async () => {
    if (importing) return
    setImporting(true)
    setError(null)
    try {
      const picked = await api.dialog.openFiles({
        title: t('dlg.pickTitle'),
        filters: [
          { name: t('dlg.filterBooks'), extensions: ['epub', 'mobi'] },
          { name: t('dlg.filterAll'), extensions: ['*'] }
        ]
      })
      if (!picked) return
      for (const path of picked) await importPath(path)
      await refresh()
    } catch (err) {
      setError({ raw: err instanceof Error ? err.message : String(err) })
    } finally {
      setImporting(false)
    }
  }

  /* ---------- Screenshot-mode automation: real-book verification ---------- */

  useAppAutotest(
    'airship-reader',
    async (path) => {
      const record = await importPath(path)
      await refresh()
      setOpenBook(record)
    },
    (m: string) => setError({ raw: m })
  )

  const runRemove = async (book: BookRecord) => {
    if (!window.confirm(t('dlg.removeQuestion', { title: book.title }))) return
    await removeBook(api, book.id)
    await refresh()
  }

  /* ---------- Reader toolbar ---------- */

  const changeFont = (delta: number) => {
    setFontScale((prev) => {
      const next = Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round((prev + delta) * 10) / 10))
      void api.settings.set('prefs', { fontScale: next })
      return next
    })
  }

  const jumpToc = (href: string) => {
    readerRef.current?.goTo(href)
    setTocOpen(false)
  }

  // The book title says "what is being read", so it goes to the middle of the title bar;
  // when the book closes it is withdrawn and the taskbar falls back to just the app name
  useEffect(() => {
    void api.window.setTitle(openBook ? (openBook.author ? `${openBook.title} · ${openBook.author}` : openBook.title) : null)
  }, [api, openBook])

  /* ---------- Render ---------- */

  const settingsEntry = (
    <Button type="button" variant="ghost" aria-label={t('btn.settings')} onClick={() => setShowSettings(true)}>
      {t('btn.settings')}
    </Button>
  )
  const settingsPanel = showSettings ? <SettingsPanel lang={lang} t={t} onClose={() => setShowSettings(false)} /> : null

  if (openBook) {
    return (
      <div className="books-reader" style={{ background: theme.paper, color: theme.ink }}>
        <header className="books-reader__bar">
          <IconButton
            icon="back"
            label={t('reader.back')}
            testId="Back"
            onClick={() => setOpenBook(null)}
          />

          <div className="row">
            <Button type="button" variant="ghost" onClick={() => setTocOpen((v) => !v)} disabled={toc.length === 0}>
              {t('reader.contents')}{toc.length ? ` ${toc.length}` : ''}
            </Button>
            <Button type="button" variant="ghost" onClick={() => changeFont(-0.1)} disabled={fontScale <= FONT_MIN}>
              A−
            </Button>
            <span className="books-reader__scale">{Math.round(fontScale * 100)}%</span>
            <Button type="button" variant="ghost" onClick={() => changeFont(0.1)} disabled={fontScale >= FONT_MAX}>
              A＋
            </Button>
            {settingsEntry}
          </div>
        </header>

        <div className="books-reader__body">
          {tocOpen && (
            <aside className="books-reader__toc">
              {toc.map((item, i) => (
                <button
                  key={`${item.href}-${i}`}
                  type="button"
                  className="books-reader__toc-item"
                  style={{ paddingLeft: 10 + item.depth * 14 }}
                  onClick={() => jumpToc(item.href)}
                >
                  {item.label || t('reader.tocItem', { n: i + 1 })}
                </button>
              ))}
            </aside>
          )}
          <ReaderView
            ref={readerRef}
            api={api}
            book={openBook}
            theme={theme}
            fontScale={fontScale}
            onProgress={handleProgress}
            onToc={setToc}
            onReady={(count) => {
              markPerf('reader first screen rendered')
              setSectionCount(count)
            }}
            onError={(m) => setError({ raw: m })}
          />
        </div>

        {error && <div className="books-reader__error">{say(error)}</div>}
        <div className="books-reader__hint">
          {t('hint.paging')} · {t('hint.section', { section: Math.min(pos.section + 1, sectionCount || 1), total: sectionCount })} ·{' '}
          {t('hint.about', { percent: sectionCount === 0 ? 0 : Math.min(100, Math.round(((pos.section + pos.fraction) / sectionCount) * 100)) })}
        </div>
        {settingsPanel}
      </div>
    )
  }

  return (
    <div className="books-shelf">
      <header className="books-shelf__head">
        <div>
          <h1 className="books-shelf__title">{t('shelf.title')}</h1>
          <p className="hint">{t('shelf.tagline')}</p>
        </div>
        <div className="books-shelf__actions">
          {settingsEntry}
          <Button type="button" variant="default" disabled={importing} onClick={() => void runImport()}>
            {importing ? t('btn.importing') : t('btn.import')}
          </Button>
        </div>
      </header>

      {error && <div className="books-shelf__error">{say(error)}</div>}

      {!hydrated ? (
        <div className="placeholder">
          {/* The library owns no wording: the accessible name comes from this app's dictionary */}
          <Spinner label={t('shelf.loading')} />
        </div>
      ) : books.length === 0 ? (
        <div className="books-shelf__empty">{t('shelf.empty')}</div>
      ) : (
        <div className="books-shelf__grid">
          {books.map((book) => (
            <Card key={book.id} className="book-card">
              <button type="button" className="book-card__cover" onClick={() => setOpenBook(book)}>
                {covers[book.id] ? (
                  <img src={covers[book.id]!} alt="" />
                ) : (
                  <span className="book-card__no-cover">{book.title.slice(0, 4)}</span>
                )}
                {book.progress && (
                  <span className="book-card__progress">
                    <span
                      className="book-card__progress-fill"
                      style={{
                        width: `${Math.round(
                          ((book.progress.section + book.progress.fraction) /
                            Math.max(1, book.progress.section + 1)) *
                            100
                        )}%`
                      }}
                    />
                  </span>
                )}
              </button>
              <div className="book-card__meta">
                <button type="button" className="book-card__title" title={book.title} onClick={() => setOpenBook(book)}>
                  {book.title}
                </button>
                <span className="book-card__sub">
                  {book.author || book.format.toUpperCase()}
                </span>
              </div>
              <Button type="button" variant="ghost" className="book-card__del" onClick={() => void runRemove(book)}>
                {t('btn.remove')}
              </Button>
            </Card>
          ))}
        </div>
      )}
      {settingsPanel}
    </div>
  )
}
