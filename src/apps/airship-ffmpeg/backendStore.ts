/**
 * The FFmpeg app's backend business: all the rules for the on-disk verbs live here;
 * the process-and-fs implementation is fed in from outside.
 *
 * `backend.ts` fills a `BackendIo` with node:fs (the bundled backend process); tests hook the same
 * `handle` onto TestAirship's in-memory volume — what gets tested is that real backend's logic, not a re-copied one.
 *
 * Why these verbs belong to the app: the renderer only renders. Reading file sizes, grabbing the first
 * few hundred bytes of a subtitle, moving the shared subtitle copy into the cache dir, clearing temp
 * files — all the app's own business; the bridge has no fs surface.
 *
 * Methods (the UI side speaks only through fileBridge.ts):
 *   stat    { path }              → { size, isDirectory } | null   unreadable (no such file) is null
 *   head    { path, bytes }       → base64 | null                  only the head is taken; no need to load a whole subtitle into memory
 *   copy    { source, target }    → null                           copy a dialog-picked path into the app's own directory
 *   remove  { path }              → null                           temp files at teardown
 *   list    { path }              → string[] | null                the shot harness looks for sample media by directory
 *
 * Paths are assembled by this app itself; there is no file gate on the bridge: the backend is a Node
 * process and node:fs is right at hand.
 */

export interface FileStat {
  size: number
  isDirectory: boolean
}

/** What the backend touches on disk — one BackendIo with node:fs in production, an in-memory one in tests */
export interface BackendIo {
  stat(path: string): Promise<FileStat | null>
  /** Read only a slice: an unreadable file gives null; do not decide what the UI shows */
  readRange(path: string, start: number, length: number): Promise<Uint8Array | null>
  copy(source: string, target: string): Promise<void>
  remove(path: string): Promise<void>
  /** Entry names in a directory; null if not a directory or unreadable */
  list(path: string): Promise<string[] | null>
}

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

const handlers: Record<string, (payload: any, io: BackendIo) => unknown | Promise<unknown>> = {
  stat: ({ path }, io) => io.stat(String(path)),

  head: async ({ path, bytes }, io) => {
    const want = Math.max(0, Math.min(Number(bytes) || 0, 1024 * 1024))
    if (want === 0) return ''
    const got = await io.readRange(String(path), 0, want)
    return got === null ? null : toB64(got)
  },

  copy: async ({ source, target }, io) => {
    await io.copy(String(source), String(target))
    return null
  },

  remove: async ({ path }, io) => {
    await io.remove(String(path))
    return null
  },

  list: ({ path }, io) => io.list(String(path))
}

/** These verbs belong to the file route; the process route recognizes its own in backend.ts — one name list, not written twice */
export function isFileMethod(method: string): boolean {
  return Object.prototype.hasOwnProperty.call(handlers, method)
}

/** One call. What goes back to humans is always plain language — even when the disk blows up, the exception message reaches the UI verbatim */
export async function handleFile(method: string, payload: unknown, io: BackendIo): Promise<unknown> {
  const handler = handlers[method]
  if (!handler) throw new Error(`Unknown backend method: ${method}`)
  return handler(payload ?? {}, io)
}
