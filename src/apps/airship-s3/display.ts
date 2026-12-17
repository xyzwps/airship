/**
 * Rendering-side display and local validation — these used to be scattered across
 * `client.ts` and `transfer.ts`; those families moved into the backend process with
 * the network layer, and what stayed on the window side is gathered here.
 *
 * Not one line of network and not one touch of disk lives in this file: it is all
 * "how to phrase this sentence, is this name acceptable". The wording is part of the
 * contract (the book pins these very sentences), so they live here, not in components.
 */

/** The server-side single-copy ceiling: 5 GB (the S3 CopyObject contract; compatible endpoints copy it) */
export const COPY_SOURCE_LIMIT = 5 * 1024 * 1024 * 1024

/** What the UI reads when the one-copy limit is exceeded: both numbers must be present (criterion OS-049) */
export function copyTooBigText(bytes: number): string {
  return `This object is ${formatSize(bytes)}, over the 5 GB server-side single-copy limit; it cannot be renamed`
}

/**
 * Checks run locally before creating a bucket; each failure must read as a plain reason.
 *
 * Only names **without dots** are accepted: that way the S3 dot rules (no adjacent
 * dots, no IP-style names) never come into play, and this file has no need to
 * restate another vendor's spec. Everything else (region-specific lengths, reserved
 * names) is left to the endpoint — when it refuses, its own words are shown.
 * An empty return string means acceptable.
 */
export function validateBucketName(name: string): string {
  if (name === '') return 'The bucket name is empty'
  if (name.length < 3 || name.length > 63) return `Bucket names must be 3 to 63 characters, this one has ${name.length}`
  if (!/^[a-z0-9-]+$/.test(name)) return 'Bucket names may only use lowercase letters, digits, and hyphens'
  if (!/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)) return 'Bucket names must start and end with a letter or digit'
  return ''
}

/**
 * Checks run locally before creating a directory.
 *
 * A directory name is one segment of a key, so only "this segment itself" is judged:
 * a slash would create several levels at once, which is not what this button does.
 * The duplicate-name check compares against **the directory rows already listed in
 * this level** — the endpoint side has no "directory exists" refusal; it would just
 * store the zero-byte marker again. An empty return string means acceptable.
 */
export function validateDirName(name: string, siblings: string[]): string {
  if (name === '') return 'The directory name is empty'
  if (name.includes('/')) return 'Do not put a slash in the directory name; create one level at a time'
  if (siblings.includes(name)) return `This level already has a directory named ${name}`
  return ''
}

/**
 * Checks run locally before renaming an object.
 *
 * The new name is one segment of the key within the current level, so the slash rule
 * matches the create-directory rule. The duplicate-name check compares against
 * **the object rows already listed in this level** (excluding itself) — the endpoint
 * does not refuse a CopyObject onto an existing target, it overwrites, so the only
 * place to stop it is before anything happens. An unchanged name is also stopped:
 * copying around and deleting, leaving the endpoint exactly as it was, is a trip not
 * worth taking. An empty return string means acceptable.
 */
export function validateRename(name: string, currentName: string, siblings: string[]): string {
  if (name === '') return 'The new name is empty'
  if (name.includes('/')) return 'Do not put a slash in the new name; rename only within this level'
  if (name === currentName) return 'The name did not change; nothing would move'
  if (siblings.includes(name)) return `This level already has an object named ${name}`
  return ''
}

/** Human-readable size: raw byte counts for stored blobs read as noise on screen */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  const text = value >= 100 ? String(Math.round(value)) : value.toFixed(1)
  return `${text} ${units[unit]}`
}

/** Human-readable time: down to the minute — seconds mean nothing in a file list */
export function formatTime(iso: string): string {
  if (iso === '') return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * The content type written into the object on upload.
 *
 * Only this small table is consulted: anything unrecognized becomes
 * `application/octet-stream`, which is S3's own default — guessing `text/plain`
 * instead would open a binary file as garbled text in the browser.
 */
const TYPES: Record<string, string> = {
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  json: 'application/json',
  csv: 'text/csv; charset=utf-8',
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf'
}

export function contentTypeOf(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return 'application/octet-stream'
  return TYPES[name.slice(dot + 1).toLowerCase()] ?? 'application/octet-stream'
}

/** Joining a key with a local file name: current prefix + file name, never a doubled slash */
export function joinKey(prefix: string, fileName: string): string {
  return prefix === '' ? fileName : `${prefix}${fileName}`
}
