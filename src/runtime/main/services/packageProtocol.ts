import { protocol } from 'electron'
import { basename, extname } from 'node:path'
import { packageFor } from './appRegistry'
import { normalizeEntryName } from './packageArchive'
import { readArchiveEntry } from './packageArchive'
import { entryOf } from '@airship/contract'
import { notRegistered } from '@airship/contract'

/**
 * `airship://<id>/<package-relative path>` — serves entries of one archive as files
 * under a document root.
 *
 * A package is a zip archive `<id>.airship`, so there is no "directory" to point at:
 * each request resolves to (which archive, which entry), and the entry's bytes are
 * decompressed separately by `packageArchive.ts`.
 *
 * Why a custom scheme instead of `file://` at an unpacked directory: that route either
 * exposes the whole userData to the renderer or needs a per-window CSP allowlist; this
 * scheme pins the reachable scope to **exactly this one package**.
 *
 * Three hard rules:
 *   1. Only registered ids resolve — an unknown package answers with the verbatim
 *      `notRegistered` sentence (same wording as the window side).
 *   2. Entry names must be package-relative: `..`, absolute paths and backslashes are
 *      always refused (PK-014).
 *   3. Read-only; no write request is accepted.
 *
 * Scheme privileges must be registered before `app.whenReady()` (a hard ordering rule
 * in Electron), so this splits into two functions, each called once from `main/index.ts`
 * at its respective point.
 */

export const AIRSHIP_SCHEME = 'airship'

/** Types sent as "text"; the rest fall back by extension, unknown ones always octet-stream */
const TEXT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8'
}

/** Register scheme privileges — must happen before app ready */
export function registerAirshipScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: AIRSHIP_SCHEME,
      privileges: {
        // standard: the URL gets a host segment, so the origin of `airship://life/index.html`
        // is computable — only then do the package's relative references and CSP 'self' mean anything
        standard: true,
        // secure: this origin counts as a secure context, so APIs like crypto.subtle and blob workers are allowed
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true
      }
    }
  ])
}

/**
 * Resolve one `airship://<id>/<relative path>` into (which archive, which entry), or
 * produce the refusal verbatim.
 *
 * Split out so this judgement is testable (PK-014): the step needs no Electron, and
 * "out-of-bounds and not-installed each have their own sentence" is exactly its contract.
 * `lookup` is the id → package accessor: production passes the registry, tests pass a table.
 */
export function resolvePackageEntry(
  requestUrl: string,
  lookup: (id: string) => { archive: string; entry: string } | null
): { archive: string; name: string } | { reason: string } {
  const url = new URL(requestUrl)
  const id = decodeURIComponent(url.hostname)
  const pkg = lookup(id)
  if (!pkg) return { reason: notRegistered(id) }

  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '')
  const name = normalizeEntryName(rel === '' ? pkg.entry : rel)
  if (name === null) {
    return {
      reason:
        `The requested entry is not in the package: ${rel || pkg.entry} ` +
        `(${id} accepts package-relative paths only)`
    }
  }
  return { archive: pkg.archive, name }
}

/** Attach the handler — call after app ready */
export function serveAirshipPackages(): void {
  protocol.handle(AIRSHIP_SCHEME, async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(`${AIRSHIP_SCHEME}: read-only, ${request.method} is not accepted`, { status: 405 })
    }

    const resolved = resolvePackageEntry(request.url, (id) => {
      const pkg = packageFor(id)
      return pkg ? { archive: pkg.archive, entry: entryOf(pkg.manifest) } : null
    })
    if ('reason' in resolved) return fail(404, resolved.reason)

    const body = readArchiveEntry(resolved.archive, resolved.name)
    if (body === null) {
      return fail(404, `This package has no entry ${resolved.name} (${basename(resolved.archive)})`)
    }
    return new Response(request.method === 'HEAD' ? null : body, {
      status: 200,
      headers: {
        'content-type': contentTypeOf(resolved.name),
        'content-length': String(body.byteLength),
        // Installing replaces the whole archive, so its mtime is the version; no caching chances — edit the package and it takes effect at once
        'cache-control': 'no-store'
      }
    })
  })
}

function contentTypeOf(name: string): string {
  const ext = extname(basename(name)).toLowerCase()
  return TEXT_TYPES[ext] ?? 'application/octet-stream'
}

function fail(status: number, reason: string): Response {
  return new Response(reason, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } })
}
