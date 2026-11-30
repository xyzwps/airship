import { handle, type LibraryIo } from '../../library/backendStore'
import { TestAirship } from '@airship/sdk/testing'

/**
 * Disk stand-in for the library backend: wires the **real `handle`** from `backendStore.ts`
 * onto TestAirship's in-memory volume.
 *
 * The renderer-side library/index.ts is only forwarding (one api.backend.invoke per verb);
 * all on-disk judgments live inside handle — the tests run the real backend logic, not a re-typed copy.
 * The volume is still the fake's `vol`, so the tests' `seed` / `text` / `vol.has` assertions work as before.
 */

/** Library root: the fake's data directory + library/, same shape as LIBRARY_ROOT in backend.ts */
export const LIB = '/fake/.airship/data/airship-reader/library'

export function fakeLibraryIo(fake: TestAirship): LibraryIo {
  const bytesOf = (hit: string | Uint8Array | undefined): Uint8Array | null =>
    hit === undefined ? null : typeof hit === 'string' ? new TextEncoder().encode(hit) : hit

  return {
    libraryPath: (...segments) => [LIB, ...segments].join('/'),

    readBytes: async (path) => bytesOf(fake.vol.get(path)),

    readRange: async (path, start, length) => {
      const all = bytesOf(fake.vol.get(path))
      if (all === null) return null
      return all.subarray(Math.max(0, start), Math.min(all.length, start + Math.max(0, length)))
    },

    writeBytes: async (path, data) => {
      fake.vol.set(path, data)
    },

    copyIn: async (source, target) => {
      const hit = fake.vol.get(source)
      if (hit === undefined) throw new Error(`Cannot read ${source}`)
      fake.vol.set(target, hit)
    },

    removeFile: async (path) => {
      fake.vol.delete(path)
    },

    fileSize: async (path) => bytesOf(fake.vol.get(path))?.length ?? null
  }
}

/** The fake with the library backend installed: id is fixed to reader, other options pass through to TestAirship */
export function libraryShelf(
  over: { picks?: Array<string[] | string | null>; files?: Record<string, string | Uint8Array> } = {}
): TestAirship {
  return new TestAirship({
    id: 'airship-reader',
    ...over,
    backend: (method, payload, _ctl, test) => handle(method, payload, fakeLibraryIo(test))
  })
}
