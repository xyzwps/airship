import { handleFile, isFileMethod, type BackendIo } from '../../backendStore'
import { TestAirship } from '@airship/sdk/testing'

/**
 * The backend's five file verbs are wired to the fake's in-memory volume: what runs is the **real** logic
 * in `backendStore.ts`, while the volume stays the one TestAirship owns — so cases still use `seed` /
 * `vol.set` / `text` assertions exactly as before.
 *
 * The volume is a flat `path → content` map; a "directory" is decided by prefix: if any entry lives under
 * `path/`, then it is a directory.
 */

function bytesOf(hit: string | Uint8Array | undefined): Uint8Array | null {
  return hit === undefined ? null : typeof hit === 'string' ? new TextEncoder().encode(hit) : hit
}

/** The directory prefix inside the flat volume (trailing separator removed) */
function dirPrefix(path: string): string {
  return `${path.replace(/[\\/]+$/, '')}/`
}

export function fakeFileIo(fake: TestAirship): BackendIo {
  return {
    stat: async (path) => {
      const hit = bytesOf(fake.vol.get(path))
      if (hit) return { size: hit.length, isDirectory: false }
      const prefix = dirPrefix(path)
      const dir = [...fake.vol.keys()].some((k) => k.startsWith(prefix) && k.length > prefix.length)
      return dir ? { size: 0, isDirectory: true } : null
    },

    readRange: async (path, start, length) => {
      const all = bytesOf(fake.vol.get(path))
      if (all === null) return null
      return all.subarray(Math.max(0, start), Math.min(all.length, start + Math.max(0, length)))
    },

    copy: async (source, target) => {
      const hit = fake.vol.get(source)
      if (hit === undefined) throw new Error(`Unreadable file: ${source}`)
      fake.vol.set(target, hit)
    },

    remove: async (path) => {
      fake.vol.delete(path)
    },

    list: async (path) => {
      const prefix = dirPrefix(path)
      const names = new Set<string>()
      for (const key of fake.vol.keys()) {
        if (!key.startsWith(prefix)) continue
        const rest = key.slice(prefix.length)
        if (rest.length > 0 && !rest.includes('/') && !rest.includes('\\')) names.add(rest)
      }
      return names.size > 0 ? [...names] : null
    }
  }
}

/** File verbs go to the real handle; anything that is not a file verb returns null so the case's own reply table takes over */
export function answerFileCall(method: string, payload: unknown, test: TestAirship): Promise<unknown> | null {
  return isFileMethod(method) ? handleFile(method, payload, fakeFileIo(test)) : null
}
