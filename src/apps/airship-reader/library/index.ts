import type { AppApi } from '@airship/contract'

/**
 * Reader's library facade: the few sentences the renderer says, translated into backend calls.
 *
 * The real work lives in `backendStore.ts` (Node side, run by the packaged backend process) —
 * records, import dedup, covers and progress are all decided and persisted there.
 * The bridge has no file verbs: the renderer only renders; the byte road belongs to the backend.
 * All that is left here — pass the arguments along, turn returned byte URLs into usable shapes.
 *
 * The contract is versioned: a public API change must bump `LIBRARY_API_VERSION`;
 * the persisted structure has its own version (the one in library.json, in `backendStore.ts`).
 *
 * Data lands under library/ in the app data directory (`~/.airship/data/airship-reader/library/`):
 *   library.json        the book index
 *   files/<id><ext>     the book body (copied in at import, not depending on the user's original path staying alive)
 *   covers/<id>.<ext>   cover images
 */

export { LIBRARY_API_VERSION } from './backendStore'

export type { BookFormat, BookMeta, BookProgress, BookRecord } from './backendStore'
import type { BookFormat, BookMeta, BookProgress, BookRecord } from './backendStore'

/** Payloads to the backend are base64; this renderer-side layer keeps taking Uint8Array: callers shouldn't care about the wire shape */
export interface AddBookInput {
  sourcePath: string
  format: BookFormat
  title: string
  author: string
  meta?: BookMeta
  /** Cover bytes; omit for no cover */
  coverBytes?: Uint8Array
  coverExt?: string
}

/**
 * Browser-side base64: no Buffer here, so chunked btoa, lest one huge string eat the stack.
 */
function toB64(bytes: Uint8Array): string {
  let out = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(out)
}

export function loadBooks(api: AppApi): Promise<BookRecord[]> {
  return api.backend.invoke<BookRecord[]>('load')
}

export function saveBooks(api: AppApi, books: BookRecord[]): Promise<void> {
  return api.backend.invoke<void>('save', { books })
}

export async function addBook(api: AppApi, input: AddBookInput): Promise<BookRecord> {
  return api.backend.invoke<BookRecord>('add', {
    sourcePath: input.sourcePath,
    format: input.format,
    title: input.title,
    author: input.author,
    meta: input.meta,
    coverB64: input.coverBytes && input.coverBytes.length > 0 ? toB64(input.coverBytes) : undefined,
    coverExt: input.coverExt
  })
}

export async function removeBook(api: AppApi, id: string): Promise<void> {
  coverCache.delete(id)
  await api.backend.invoke<void>('remove', { id })
}

export async function setProgress(api: AppApi, id: string, progress: BookProgress | null): Promise<void> {
  await api.backend.invoke<void>('progress', { id, progress })
}

/** Ask the size before import: unreadable means null, and the UI reports the error from that */
export function fileSize(api: AppApi, path: string): Promise<number | null> {
  return api.backend.invoke<number | null>('sizeOf', { path })
}

/** A slice of bytes (base64) — foliate only ever asks for the range one section needs; the whole book never enters memory */
export function readRange(
  api: AppApi,
  where: { path?: string; rel?: string; id?: string },
  start: number,
  length: number
): Promise<string> {
  return api.backend.invoke<string>('range', { ...where, start, length })
}

/**
 * Turn the cover into a URL `<img>` can use directly.
 *
 * The backend reads the image into a data: URL and hands it back: the app window's CSP allows
 * `'self' blob: data:`, while the page itself loads over `file://` — Chromium does not count
 * `file:` subresources as `'self'`, so a URL assembled that way gets blocked and the shelf shows
 * a field of broken images. The data URL arrives with the message, saving the renderer another
 * byte decode.
 *
 * Cached per book by id: every shelf refresh re-fetches the URLs, and the backend shouldn't have
 * to hit the disk each time.
 */
const coverCache = new Map<string, string>()

export async function coverUrl(api: AppApi, book: BookRecord): Promise<string | null> {
  if (!book.cover) return null
  const cached = coverCache.get(book.id)
  if (cached) return cached

  const url = await api.backend.invoke<string | null>('cover', { id: book.id })
  if (url) coverCache.set(book.id, url)
  return url
}
