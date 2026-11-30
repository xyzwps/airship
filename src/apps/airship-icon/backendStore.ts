/**
 * Icon Helper's backend business: write the renderer-computed bytes to the user-picked target, and
 * read the picked SVG back.
 *
 * `backend.ts` feeds this handle node:fs; the cases wire the same `handle` onto TestAirship's memory
 * volume. The icons themselves (rasterize / buildIco) are still computed renderer-side — that's
 * canvas-and-bytes work, no disk involved.
 *
 * Public methods (renderer-side fileBridge.ts is the only speaker):
 *   read  {path}            → base64 | null   the picked SVG; unreadable means null, and the UI says so
 *   write {path, b64}       → null            the save-dialog target: png and ico share this one route
 *
 * Bytes always cross the message surface as base64 — the wire format between backend and renderer,
 * on the order of tens of KB.
 */

/** The disk touches the backend needs — real node:fs in production, in-memory in the test cases. */
export interface BackendIo {
  /** Null when unreadable (no such file, or it's a directory) */
  readBytes(path: string): Promise<Uint8Array | null>
  /** Create the parent directory before writing */
  writeBytes(path: string, data: Uint8Array): Promise<void>
}

const handlers: Record<string, (payload: any, io: BackendIo) => unknown | Promise<unknown>> = {
  read: async ({ path }, io) => {
    const bytes = await io.readBytes(String(path))
    return bytes === null ? null : toB64(bytes)
  },

  write: async ({ path, b64 }, io) => {
    await io.writeBytes(String(path), fromB64(String(b64 ?? '')))
    return null
  }
}

/** One call. When disk work explodes, the exception message surfaces verbatim — it must be speakable to a user, never a stack */
export async function handle(method: string, payload: unknown, io: BackendIo): Promise<unknown> {
  const handler = handlers[method]
  if (!handler) throw new Error(`unrecognized backend method: ${method}`)
  return handler(payload ?? {}, io)
}

/* ---------------- base64: the only encoding across the message surface ---------------- */

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

function fromB64(b64: string): Uint8Array {
  const buf = Buffer.from(b64, 'base64')
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}
