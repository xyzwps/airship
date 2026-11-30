import type { AppApi } from '@airship/contract'

/**
 * The adapter between the runtime-side settings shape and the old localStorage shape.
 *
 * Albedo's autosave, language and recent fonts used to go through localStorage (synchronous read
 * and write, failures thrown);
 * inside a package that layer becomes `api.settings`, but the upper layers keep **the same synchronous face**:
 *   read: an in-memory mirror, a value immediately;
 *   write: into the mirror first, then the pending-write queue; `flush()` is awaited by the saveNow layer.
 * A flush failing midway must throw — that is exactly what makes the save-state light able to read
 * "unsaved", it cannot be swallowed.
 * Every persisted key/value is a JSON string (the same byte shape as the old localStorage entries).
 */

export interface Store {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  hydrate(): Promise<void>
  flush(): Promise<void>
}

export const STORE_KEYS = {
  doc: 'doc',
  source: 'source',
  underlay: 'underlay',
  lang: 'lang',
  recentFonts: 'recentFonts'
} as const

export function createStore(api: AppApi): Store {
  const mirror = new Map<string, string>()
  const dirty = new Map<string, string | null>()

  return {
    getItem: (key) => (mirror.has(key) ? mirror.get(key)! : null),

    setItem: (key, value) => {
      mirror.set(key, value)
      dirty.set(key, value)
    },

    removeItem: (key) => {
      mirror.delete(key)
      dirty.set(key, null)
    },

    hydrate: async () => {
      const dump = await api.settings.dump()
      for (const [k, v] of Object.entries(dump)) {
        if (typeof v === 'string') {
          mirror.set(k, v)
          dirty.delete(k)
        }
      }
    },

    flush: async () => {
      if (dirty.size === 0) return
      const batch = [...dirty.entries()]
      dirty.clear()
      for (let i = 0; i < batch.length; i += 1) {
        const [k, v] = batch[i]!
        try {
          await api.settings.set(k, v)
        } catch (err) {
          // this entry and the ones after it never got written: mark dirty again so the next flush retries, and hand the original message to the caller

          for (let j = i; j < batch.length; j += 1) dirty.set(batch[j]![0], batch[j]![1])
          throw err
        }
      }
    }
  }
}
