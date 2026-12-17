import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'

/**
 * Local preview of the official site: `node code/serve-site.mjs [port]` (entry recipe `just site [port]`)
 *
 * src/websites is purely static with no build step — this script does one thing only: serve those files
 * as an http site, so relative links, CSP-independent fonts and cross-page behavior behave in the browser
 * exactly as in a real deployment (under file://, paths and fetch behavior can differ).
 *
 * Three hard rules:
 *   bind to 127.0.0.1 only — the preview is a local matter, the repo directory must not be exposed to the LAN;
 *   the path must stay inside src/websites — `..` and escapes get a plain 404, no "clever" fallback of any kind;
 *   every response is no-store — edit, refresh, see it; no stale page passing itself off as the new change.
 */

const ROOT = resolve(import.meta.dirname, '..')
const SITE = join(ROOT, 'src', 'websites')

const PORT = Number(process.argv[2] ?? process.env.AIRSHIP_SITE_PORT ?? 4321)
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`port "${process.argv[2]}" is not an integer in 1-65535`)
  process.exit(1)
}

if (!existsSync(join(SITE, 'index.html'))) {
  console.error(`cannot find ${SITE}\\index.html — this previews the src/websites directory, no other location is covered here`)
  process.exit(1)
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
}

/** Map a URL path to a real file inside the site directory; out-of-bounds or missing returns null */
function fileFor(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0].split('#')[0])
  let rel = normalize(clean.replace(/^\/+/, '')).replace(/^(\.\.[\\/])+/, '')
  if (rel === '' || rel === '.') rel = 'index.html'
  let abs = resolve(SITE, rel)
  if (existsSync(abs) && statSync(abs).isDirectory()) abs = join(abs, 'index.html')
  // The escape judgment: the result must still be under SITE (separator included, so a same-prefix directory like src/websites-evil cannot sneak through)
  if (abs !== SITE && !abs.startsWith(SITE + sep)) return null
  if (!existsSync(abs) || !statSync(abs).isFile()) return null
  return abs
}

const server = createServer((req, res) => {
  const abs = fileFor(req.url ?? '/')
  if (!abs) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(
      '<!doctype html><meta charset="utf-8"><title>Page not found</title>' +
        '<p style="font:16px/1.7 system-ui;padding:40px">No such page in the preview: <code>' +
        String(req.url ?? '/').replace(/[<>&]/g, '') +
        '</code><br><a href="/">Home</a> · <a href="/develop.html">Tutorial</a></p>'
    )
    console.log(`404  ${req.url}`)
    return
  }
  const body = readFileSync(abs)
  res.writeHead(200, {
    'Content-Type': MIME[extname(abs).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  })
  res.end(req.method === 'HEAD' ? undefined : body)
  console.log(`200  ${req.url}  →  ${abs.slice(SITE.length + 1).split(sep).join('/')}`)
})

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`port ${PORT} is already taken: use another one, pass it as an argument like: just site 5173`)
    process.exit(1)
  }
  throw err
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`site preview: http://127.0.0.1:${PORT}/`)
  console.log(`  home     http://127.0.0.1:${PORT}/`)
  console.log(`  tutorial http://127.0.0.1:${PORT}/develop.html`)
  console.log(`  中文     http://127.0.0.1:${PORT}/zh/`)
  console.log(`  root    ${SITE}`)
  console.log('Ctrl+C to stop')
})
