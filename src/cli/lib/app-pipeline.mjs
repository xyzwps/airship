/**
 * The pipeline shared by dev mode and running the built artifact: locate the app directory → read the
 * manifest → vite build → pack it.
 *
 * dev and start only diverge at the last step: dev additionally starts a vite dev server and hands the
 * entry document's full address (`AIRSHIP_DEV_URL`) to the runtime — the window loads the source served
 * by the dev server (that is what makes hot reload work), while the package only supplies the manifest
 * and the icon needed at registration time. This is exactly the road `just dev` takes inside the repo,
 * walked once more for external authors.
 *
 * The icon road is the same inside and outside the repo (PK-036 / PK-039): the source image and the
 * self-supplied multi-size icon.ico in the app directory are copied into the build output together, and
 * no format conversion happens at pack time — so a package can be produced on any machine. A missing
 * icon.ico fails loudly; a package "wearing the runtime's taskbar icon" is never let through.
 */

import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { build, createServer } from 'vite'
import { ICON_NAME, ICON_PATTERN, PACKAGE_BACKEND_ENTRY, RETIRED_ICON_PATTERN, WINDOWS_ICON_NAME } from '@airship/contract'
import { packPackage } from './pack.mjs'
import { findAppManifestFile, readAppManifest } from './manifest.mjs'

/**
 * Locate the app directory: the two layouts of a single-app project — `<project>/src` (the scaffold
 * default) and app files placed directly at the project root.
 * The dev server's root is the project root: the entry document address is `<url>/src/index.html` or
 * `<url>/index.html`, and the launcher hands the complete document URL to the runtime — the runtime
 * knows no directory layout at all.
 */
export function locateApp(projectRoot) {
  for (const dir of [join(projectRoot, 'src'), projectRoot]) {
    if (existsSync(join(dir, 'index.html')) && findAppManifestFile(dir)) {
      return { appDir: dir }
    }
  }
  throw new Error(
    `no app found: ${projectRoot} must have index.html and app.ts (or app.mjs / app.js) under src/ or at the project root`
  )
}

/**
 * Tailwind runs only for an app that declared @airship/components in its own package.json: without
 * the declaration a project's CSS is passed through untouched, so the bytes an author already
 * reviewed stay the bytes they get. Read lazily — a project that never uses the component library
 * never needs @tailwindcss/vite installed.
 */
async function tailwindPlugins(...pkgDirs) {
  for (const dir of pkgDirs) {
    const file = join(dir, 'package.json')
    if (!existsSync(file)) continue
    const manifest = JSON.parse(readFileSync(file, 'utf8'))
    if ('@airship/components' in (manifest.devDependencies ?? {})) {
      const { default: tailwindcss } = await import('@tailwindcss/vite')
      return [tailwindcss()]
    }
  }
  return []
}

/** One build: vite runs with an inline config; projects are not required to carry a vite.config. The id is injected via define to the SDK host (the package's window identity) */
async function buildApp(appDir, outDir, id) {
  const { default: react } = await import('@vitejs/plugin-react')
  const { airshipCspPlugin } = await import('@airship/sdk/vite')
  await build({
    configFile: false,
    root: appDir,
    base: './',
    logLevel: 'warn',
    define: { 'import.meta.env.AIRSHIP_APP_ID': JSON.stringify(id) },
    resolve: {
      // two copies of react inside one package blow up the hooks immediately
      dedupe: ['react', 'react-dom', 'react/jsx-runtime']
    },
    plugins: [react(), ...(await tailwindPlugins(appDir)), airshipCspPlugin()],
    build: {
      outDir,
      emptyOutDir: true,
      sourcemap: false,
      modulePreload: { polyfill: false }
    }
  })
}

/**
 * Icons are a file convention — vite does not move them: the source image at the package root and the
 * self-supplied icon.ico are both copied into the build output.
 *
 * Only `icon.png` counts as the source image (svg / jpg / jpeg / webp retired on 2026-11-26). If the app
 * directory root still holds one of those formats, this fails loudly — no icon format is converted
 * anywhere in the repo; re-exporting the png is the author's step. A build where "the output has no
 * source image, discovered only at the last pack step" is never let through.
 */
export function copyIcons(appDir, outDir) {
  const names = readdirSync(appDir)
  const stale = names.filter((n) => RETIRED_ICON_PATTERN.test(n))
  if (stale.length > 0) {
    throw new Error(
      `only ${ICON_NAME} counts as the source image: the ${stale.join(', ')} at the root of ${appDir} is a retired format — ` +
        `re-export a ${ICON_NAME} with an external tool (neither packing nor install converts formats) and delete the old file from the directory root`
    )
  }
  for (const name of names) {
    if (ICON_PATTERN.test(name) || name === WINDOWS_ICON_NAME) {
      cpSync(join(appDir, name), join(outDir, name))
    }
  }
}

/**
 * The backend follows the file convention: a `backend.ts` or `backend.js` in the app directory means a
 * backend, its absence means none.
 * Not read from the manifest, not configured — simple apps keep it in one flat file; complex apps
 * organize their own directories under that file, and esbuild bundles everything it imports into the
 * single `backend.js` at the package root (utilityProcess.fork eats a real file on disk, so the package
 * must carry compiled JS; node built-ins stay external, everything else travels inside the package).
 * Both files present means the author did not decide — fail loudly; a compile failure also fails loudly,
 * never producing a package that "quietly has no backend".
 */
export async function compileBackend(appDir, outDir) {
  const ts = join(appDir, 'backend.ts')
  const js = join(appDir, 'backend.js')
  const hasTs = existsSync(ts)
  const hasJs = existsSync(js)
  if (hasTs && hasJs) {
    throw new Error(
      'exactly one backend entry: both backend.ts and backend.js exist — keep one; this file organizes its own directory'
    )
  }
  const entry = hasTs ? ts : hasJs ? js : null
  if (!entry) return
  const { build: bundle } = await import('esbuild')
  await bundle({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: join(outDir, PACKAGE_BACKEND_ENTRY),
    logLevel: 'warning'
  })
}

/** Build + pack. All intermediates live in the system temp directory; only the package lands in packagesOut. */
export async function buildAndPack({ projectRoot, id, packagesOut }) {
  const { appDir } = locateApp(projectRoot)
  const work = mkdtempSync(join(tmpdir(), 'airship-cli-'))
  try {
    const appTs = findAppManifestFile(appDir)
    // the id's single source of truth is package.json's name (its shape was validated by the command line); packing injects it into the manifest, app.ts never writes it
    const manifest = await readAppManifest({ appTs, workDir: work, id })
    const built = join(work, `built-${id}`)
    await buildApp(appDir, built, id)
    copyIcons(appDir, built)
    await compileBackend(appDir, built)
    const { file } = packPackage({ srcDir: built, outRoot: resolve(projectRoot, packagesOut), manifest })
    return { file, manifest }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/**
 * Dev mode: build and pack (registration only reads the manifest and the icon) → start a vite dev
 * server → launch the installed runtime.
 * The window loads the dev server's sources — edit a line, refresh, see it; the runtime's home is
 * redirected wholesale to the project's `.airship-dev/<id>`, so it never fights the everyday apps for
 * the single-instance lock.
 */
export async function runDev({ projectRoot, id, port = 5177, packagesOut = 'dist-apps' }) {
  const { spawn } = await import('node:child_process')
  const { appDir } = locateApp(projectRoot)
  console.log(`[airship] building the package for ${id} (registration only reads the manifest and the icon)`)
  const { file } = await buildAndPack({ projectRoot, id, packagesOut })

  const server = await createServer({
    configFile: false,
    root: projectRoot,
    logLevel: 'warn',
    plugins: [...(await tailwindPlugins(projectRoot, appDir))],
    server: { host: '127.0.0.1', port, strictPort: true }
  })
  await server.listen()
  const url = server.resolvedUrls?.local[0]?.replace(/\/$/, '')
  if (!url) throw new Error('the vite dev server started but never reported a local address')

  const { findRuntime } = await import('./runtime.mjs')
  const exe = findRuntime()
  // what dev swaps is the whole home (AIRSHIP_HOME), not just Electron's userData:
  // data, settings, the book library and the browser profile all land in the project's .airship-dev/<id>; the everyday copy is not touched by one byte.
  const airshipHome = join(projectRoot, '.airship-dev', id)
  // the complete document URL goes to the runtime — it no longer guesses directory layouts (AIRSHIP_DEV_URL is exactly the address this window should load)
  const rel = relative(projectRoot, appDir).split(sep).join('/')
  const devDoc = `${url}/${rel === '' ? '' : `${rel}/`}index.html`
  console.log(`[airship] dev server ${url} — edit sources under ${appDir}, refresh in the window to see them`)
  console.log(`[airship] runtime ${exe} (window data lives in .airship-dev/${id}, the everyday ~/.airship is untouched)`)
  const child = spawn(exe, [file], {
    cwd: projectRoot,
    stdio: 'ignore',
    env: { ...process.env, AIRSHIP_DEV_URL: devDoc, AIRSHIP_HOME: airshipHome }
  })

  let closing = false
  const shutdown = () => {
    if (closing) return
    closing = true
    if (child.exitCode === null && child.signalCode === null) child.kill()
    void server.close().finally(() => process.exit(0))
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  child.on('exit', (code) => {
    console.log(`[airship] the runtime exited (code ${code}); closing the dev server along with it`)
    shutdown()
  })
  return { child, server, file }
}

/** Run the built artifact directly: after build-and-pack, point the package at the installed runtime — the same road as double-clicking the shortcut */
export async function runStart({ projectRoot, id, packagesOut = 'dist-apps' }) {
  const { spawn } = await import('node:child_process')
  const { file } = await buildAndPack({ projectRoot, id, packagesOut })
  const { findRuntime } = await import('./runtime.mjs')
  const exe = findRuntime()
  console.log(`[airship] ${file} → ${exe}`)
  return new Promise((done, fail) => {
    const child = spawn(exe, [file], { cwd: projectRoot, stdio: 'inherit' })
    child.on('error', fail)
    child.on('exit', (code) => done(code ?? 0))
  })
}
