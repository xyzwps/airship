import { readFileSync, statSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'

/**
 * Read one airship package (a zip archive).
 *
 * Two deliberate choices:
 *
 *   1. **Only the entry you need is decompressed**. fflate's `unzipSync(data, { filter })`
 *      walks the central directory first and skips every entry whose filter returns
 *      false — so listing names and fetching one file never expand the whole archive.
 *      (This API was confirmed by reading node_modules/fflate's type definitions, not
 *      from memory: `UnzipOptions.filter?: UnzipFileFilter`, documented as
 *      "extract only certain files".)
 *   2. **Cache invalidation by mtime + byte size**. Installing replaces the whole
 *      archive and renaming changes the mtime; there is no incremental invalidation,
 *      because "the package was edited in place by a few bytes" is a situation we do
 *      not support — reinstalling means replacing the file.
 *
 * Entry names are always package-relative paths (forward slashes). Out-of-bounds forms
 * (`..`, absolute paths, backslashes) are treated as nonexistent — no "strip the prefix
 * and retry" fallback: that would turn a request that must be rejected into an
 * accidental hit.
 */

const cache = new Map<string, { mark: string; names: string[] }>()

function stamp(archive: string): string {
  const st = statSync(archive)
  return `${st.mtimeMs}:${st.size}`
}

function bytes(archive: string): Uint8Array {
  return new Uint8Array(readFileSync(archive))
}

/** Entry names inside the archive (nothing is decompressed); throws when unreadable so the caller can write the reason into the problem list */
export function archiveEntryNames(archive: string): string[] {
  const mark = stamp(archive)
  const hit = cache.get(archive)
  if (hit && hit.mark === mark) return hit.names

  const names: string[] = []
  // The filter only collects names and always returns false: not a single byte is decompressed
  unzipSync(bytes(archive), {
    filter: (file) => {
      names.push(file.name)
      return false
    }
  })
  cache.set(archive, { mark, names })
  return names
}

/**
 * Fetch one entry's bytes. Returns null when absent (the caller owns the sentence
 * "this file is not in the package").
 *
 * Even after a name-table cache hit the archive is unzipped once more — the filter
 * picks out that single entry, so the cost is one file, not the whole package.
 */
export function readArchiveEntry(archive: string, name: string): Uint8Array | null {
  const safe = normalizeEntryName(name)
  if (safe === null) return null
  const names = archiveEntryNames(archive)
  if (!names.includes(safe)) return null
  const out = unzipSync(bytes(archive), { filter: (file) => file.name === safe })
  return out[safe] ?? null
}

/** Fetch one text entry (used for the manifest and html) */
export function readArchiveText(archive: string, name: string): string | null {
  const raw = readArchiveEntry(archive, name)
  return raw === null ? null : strFromU8(raw)
}

/**
 * Entry-name normalization: only package-relative paths are accepted.
 * Out-of-bounds, absolute, or backslash forms return null (the caller states the refusal verbatim).
 */
export function normalizeEntryName(input: string): string | null {
  const trimmed = input.replace(/^\/+/, '')
  if (trimmed === '' || trimmed.includes('\\')) return null
  const segments = trimmed.split('/')
  if (segments.some((s) => s === '..' || s === '')) return null
  return segments.join('/')
}

/** Drop an archive's cache when the archive changed (reinstalled or deleted) */
export function forgetArchive(archive: string): void {
  cache.delete(archive)
}
