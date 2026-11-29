import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { appSettingsFile } from './paths'
import { log } from './logging'
import type { SettingsScope } from '@airship/contract'

/**
 * Settings storage: one JSON file per app. The runtime holds no settings file of its
 * own — window look such as theme also lands in the app's own file (written through
 * the theme:set channel, not the settings face).
 *
 * One copy stays in memory; writes hit disk via "temp file + rename" so a crash in the
 * middle cannot corrupt the original. Keys are flat strings; values must be JSON-serializable.
 */

type Store = Record<string, unknown>

const cache = new Map<string, Store>()

function fileFor(app: SettingsScope): string {
  return appSettingsFile(app)
}

function load(app: SettingsScope): Store {
  const hit = cache.get(app)
  if (hit) return hit

  const file = fileFor(app)
  let store: Store = {}
  try {
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        store = parsed as Store
      }
    }
  } catch (err) {
    // A corrupt file is not fatal: keep a .bad copy for inspection, restart from empty settings
    log.error(app, 'settings file failed to parse, reset to empty', {
      file,
      error: String(err)
    })
    try {
      renameSync(file, file + '.bad')
    } catch {
      /* If the rename fails, so be it */
    }
  }

  cache.set(app, store)
  return store
}

/**
 * Rename into place.
 *
 * On Windows a freshly written file is often held briefly by antivirus or an indexer,
 * so rename throws EPERM — the data is not broken, a short wait succeeds, hence a few
 * retries; only a persistent failure is thrown (no silent downgrade to overwrite-in-place,
 * which would forfeit the "a crash leaves no half-written file" guarantee).
 */
function renameIntoPlace(tmp: string, file: string): void {
  const delays = [0, 20, 60, 150, 300]
  let lastErr: unknown = null
  for (const wait of delays) {
    try {
      if (wait) sleepSync(wait)
      renameSync(tmp, file)
      return
    } catch (err) {
      lastErr = err
      const code = (err as NodeJS.ErrnoException).code
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'ENOTEMPTY') break
    }
  }
  throw lastErr
}

/** Synchronous wait: persisting settings is a sync operation in the main process; not worth going async for it */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function persist(app: SettingsScope): void {
  const file = fileFor(app)
  const store = cache.get(app) ?? {}
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8')
  renameIntoPlace(tmp, file)
}

export const settings = {
  get<T>(app: SettingsScope, key: string, fallback: T): T {
    const store = load(app)
    const value = store[key]
    return value === undefined ? fallback : (value as T)
  },

  set<T>(app: SettingsScope, key: string, value: T): void {
    const store = load(app)
    if (value === undefined) {
      delete store[key]
    } else {
      store[key] = value as unknown
    }
    persist(app)
  },

  dump(app: SettingsScope): Store {
    // Return a copy — never hand the renderer side a live reference it could mutate
    return { ...load(app) }
  }
}
