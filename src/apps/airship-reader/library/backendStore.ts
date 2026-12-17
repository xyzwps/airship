/**
 * Reader's own library: index, import dedup, covers, progress — **all backend business lives here**.
 *
 * Everything disk-facing goes through one `LibraryIo`: `backend.ts` feeds it node:fs (the packaged
 * backend process; data directory from `AIRSHIP_DATA_DIR`); tests wire the same `handle` onto an
 * in-memory volume of a fake — what gets tested is the real backend logic, not a re-typed copy.
 *
 * Public methods (the renderer-side library/index.ts is the only speaker):
 *   load                        → BookRecord[]        no index means an empty list; a wrong version gets the "delete the index and re-import" message
 *   save   {books}                                     full rewrite of library.json (serialized, no stomping each other)
 *   add    {sourcePath, …}      → BookRecord           dedup before copying; cover bytes come from the renderer (base64)
 *   remove {id}                 → null                 index lands first; an undeletable copy is tolerated
 *   progress {id, progress}     → null
 *   cover  {id}                 → data URL | null      cover bytes turned into a URL `<img>` can use directly
 *   sizeOf {path}               → number | null        source file size before import (dedup and unreadable checks)
 *   range  {path|rel|id, start, length} → base64       foliate's random reads: one slice at a time, never the whole book
 *
 * The contract is versioned: a public API change must bump `LIBRARY_API_VERSION`;
 * the persisted structure has its own version (the one in library.json).
 *
 * Data lands under library/ in the app data directory (`~/.airship/data/airship-reader/library/`):
 *   library.json        the book index
 *   files/<id><ext>     the book body (copied in at import, not depending on the user's original path staying alive)
 *   covers/<id>.<ext>   cover images
 *
 * The library only stores and indexes. Metadata and covers are supplied by whoever imports:
 * Reader reads EPUB/MOBI metadata and covers with foliate-js, which is why bytes must be able to
 * travel back to the renderer. That way the library binds to no rendering library.
 */

export const LIBRARY_API_VERSION = 1

/** Format is the library's own domain concept (it is, well, a book library) */
export type BookFormat = 'epub' | 'mobi'

/**
 * Per-book extras.
 *
 * Deliberately an open key-value map instead of one dedicated field per format: foliate has
 * sections, other formats have other things. The moment a format-specific key lands on BookRecord,
 * the library starts speaking for one format. Key names are the caller's business; this module
 * only guarantees they are stored and read back.
 */
export type BookMeta = Record<string, number | string>

export interface BookProgress {
  /** Section index (foliate's section index) */
  section: number
  /** In-section progress 0~1 */
  fraction: number
  /** EPUB's CFI; resuming prefers it; if missing, fall back to section+fraction */
  cfi: string | null
  updatedAt: string
}

export interface BookRecord {
  id: string
  title: string
  author: string
  format: BookFormat
  /** Relative to the library root: files/<id><ext> */
  file: string
  /** Relative to the library root: covers/<id>.<ext>, null when there is no cover */
  cover: string | null
  size: number
  addedAt: string
  progress: BookProgress | null
  /** Extras, see BookMeta */
  meta: BookMeta
}

interface LibraryFile {
  version: number
  books: BookRecord[]
}

/**
 * Persisted-structure version.
 *
 * v1 → v2: BookRecord's `pages` (format-specific) became the generic `meta`.
 * No silent migration, no compatibility fields — a version mismatch is a loud error, and
 * "delete library.json and re-import" is the only way out.
 * Migration code is long-term debt; the self-use stage doesn't warrant carrying it.
 */
const DATA_VERSION = 2

const INDEX = 'library.json'

/** The handful of disk things the backend does — one real node:fs set, one in-memory set for tests */
export interface LibraryIo {
  /** Join a path under the library root (never escapes it) */
  libraryPath(...segments: string[]): string
  /** A miss (no such file) is null */
  readBytes(path: string): Promise<Uint8Array | null>
  /** Read one slice only: a big book shouldn't be fully loaded into memory for a single section */
  readRange(path: string, start: number, length: number): Promise<Uint8Array | null>
  /** Create parent directories before writing */
  writeBytes(path: string, data: Uint8Array): Promise<void>
  /** Copy in from an absolute path outside the library */
  copyIn(source: string, target: string): Promise<void>
  removeFile(path: string): Promise<void>
  /** Nonexistent file is null */
  fileSize(path: string): Promise<number | null>
}

export interface BackendAddInput {
  sourcePath: string
  format: BookFormat
  title: string
  author: string
  meta?: BookMeta
  /** Cover bytes in base64; omit for no cover */
  coverB64?: string
  coverExt?: string
}

let writeQueue: Promise<void> = Promise.resolve()

function serialize(file: LibraryFile): string {
  return `${JSON.stringify(file, null, 2)}\n`
}

async function readText(io: LibraryIo, path: string): Promise<string | null> {
  const bytes = await io.readBytes(path)
  return bytes === null ? null : new TextDecoder('utf-8').decode(bytes)
}

async function indexPathOf(io: LibraryIo): Promise<string> {
  return io.libraryPath(INDEX)
}

async function load(io: LibraryIo): Promise<BookRecord[]> {
  const text = await readText(io, await indexPathOf(io))
  if (text === null) return []

  const parsed = JSON.parse(text) as Partial<LibraryFile>
  if (!parsed || !Array.isArray(parsed.books)) throw new Error('Library index has an invalid format')

  if (parsed.version !== DATA_VERSION) {
    throw new Error(
      `Library index is v${parsed.version ?? '?'}, but this package only accepts v${DATA_VERSION}. ` +
        'Delete ~/.airship/data/airship-reader/library/library.json and re-import the books (the book files and covers are untouched).'
    )
  }

  return parsed.books.filter((b): b is BookRecord => Boolean(b && typeof b.id === 'string'))
}

function save(io: LibraryIo, books: BookRecord[]): Promise<void> {
  const pending = writeQueue
    .catch(() => undefined)
    .then(async () => {
      const path = await indexPathOf(io)
      await io.writeBytes(path, new TextEncoder().encode(serialize({ version: DATA_VERSION, books })))
    })
  writeQueue = pending.catch(() => undefined)
  return pending
}

function createBookId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function extOf(path: string, fallback: string): string {
  const m = /\.([a-z0-9]{1,5})$/i.exec(path)
  return m?.[1]?.toLowerCase() ?? fallback
}

/** Library-relative locations (files/… and covers/…) turned into absolute paths */
function absOf(io: LibraryIo, rel: string): string {
  return io.libraryPath(rel)
}
const COVER_MIME: Record<string, string> = {
  png: 'image/png',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif'
}

function mimeOf(rel: string): string {
  const ext = rel.split('.').pop()?.toLowerCase() ?? 'jpg'
  return COVER_MIME[ext] ?? 'image/jpeg'
}

/**
 * Locating one random read:
 *   path — an absolute disk path (the original file picked in the dialog; foliate must read it before import)
 *   rel  — a position relative to the library root
 *   id   — a book record id; reads the copy stored in the library
 * The backend is the app's own packaged Node process; it builds paths itself and there is no file gate on the bridge.
 */
async function locate(io: LibraryIo, payload: { id?: string; path?: string; rel?: string }): Promise<string> {
  if (typeof payload.path === 'string' && payload.path !== '') return payload.path
  if (typeof payload.rel === 'string' && payload.rel !== '') return absOf(io, payload.rel)
  const book = (await load(io)).find((b) => b.id === payload.id)
  if (!book) throw new Error(`No such book in the library: ${String(payload.id)}`)
  return absOf(io, book.file)
}

const handlers: Record<string, (payload: any, io: LibraryIo) => unknown | Promise<unknown>> = {
  load: (_p, io) => load(io),

  save: async ({ books }, io) => {
    await save(io, books as BookRecord[])
    return null
  },

  /** Copy an external file into the library and register it. Returns the new record; a duplicate import returns the existing one. */
  add: async (input, io) => {
    const books = await load(io)

    // Dedup before copying: copy-then-delete can bite when Windows briefly locks a freshly created
    // file — an undeletable orphan nobody recognizes stays behind. If we never copy, we never delete.
    const size = (await io.fileSize(input.sourcePath)) ?? 0
    const dup = books.find((b) => b.size === size && b.title === input.title)
    if (dup) return dup

    const id = createBookId()
    const ext = extOf(input.sourcePath, input.format as BookFormat)
    const fileRel = `files/${id}.${ext}`
    await io.copyIn(input.sourcePath, absOf(io, fileRel))

    let coverRel: string | null = null
    if (typeof input.coverB64 === 'string' && input.coverB64 !== '') {
      const cext = input.coverExt ?? 'jpg'
      coverRel = `covers/${id}.${cext}`
      await io.writeBytes(absOf(io, coverRel), fromB64(input.coverB64 as string))
    }

    const record: BookRecord = {
      id,
      title: input.title,
      author: input.author,
      format: input.format as BookFormat,
      file: fileRel,
      cover: coverRel,
      size,
      addedAt: new Date().toISOString(),
      progress: null,
      meta: (input.meta ?? {}) as BookMeta
    }

    await save(io, [record, ...books])
    return record
  },

  remove: async ({ id }, io) => {
    const books = await load(io)
    const target = books.find((b) => b.id === id)
    if (!target) return null

    await save(io, books.filter((b) => b.id !== id))
    await io.removeFile(absOf(io, target.file)).catch(() => undefined)
    if (target.cover) await io.removeFile(absOf(io, target.cover)).catch(() => undefined)
    return null
  },

  progress: async ({ id, progress }, io) => {
    const books = await load(io)
    await save(
      io,
      books.map((b) => (b.id === id ? { ...b, progress: (progress ?? null) as BookProgress | null } : b))
    )
    return null
  },

  /** Turn the cover into a URL `<img>` can use directly; null if the library has no such book or no cover */
  cover: async ({ id }, io) => {
    const book = (await load(io)).find((b) => b.id === id)
    if (!book?.cover) return null
    const bytes = await io.readBytes(absOf(io, book.cover))
    if (bytes === null) return null
    return `data:${mimeOf(book.cover)};base64,${toB64(bytes)}`
  },

  sizeOf: async ({ path, rel, id }, io) => await io.fileSize(await locate(io, { path, rel, id })),

  range: async ({ id, path, rel, start, length }, io) => {
    const target = await locate(io, { id, path, rel })
    const from = Math.max(0, Number(start) || 0)
    const want = Math.max(0, Number(length) || 0)
    if (want === 0) return ''
    const bytes = await io.readRange(target, from, want)
    return bytes === null ? '' : toB64(bytes)
  }
}

/** One call. What goes back to a human is always plain words — an unknown method or a disk blow-up, both surface their exception message straight to the UI */
export async function handle(method: string, payload: unknown, io: LibraryIo): Promise<unknown> {
  const handler = handlers[method]
  if (!handler) throw new Error(`Method the backend does not know: ${method}`)
  return handler(payload ?? {}, io)
}

/* ---------------- base64: the only encoding for bytes over the message plane ----------------
 *
 * Between the backend and the renderer only structured-clone strings travel; we don't bet on
 * TypedArray surviving the process hop: a book slice is 64KB-scale, and the extra third is
 * negligible across local processes.
 * Buffer exists in both the real backend (node) and the tests (vitest's node environment).
 */
function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

function fromB64(b64: string): Uint8Array {
  const buf = Buffer.from(b64, 'base64')
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}
