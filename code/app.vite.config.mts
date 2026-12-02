import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { airshipCspPlugin } from '@airship/sdk/vite'

/**
 * The build config for one airship package — called per app by `code/build-apps.mjs`.
 *
 * Three inconspicuous rules, each of the "get it wrong and the app will not load" kind:
 *
 *   1. `root` is exactly that app directory. Vite copies input-html paths relative to root **verbatim into
 *      the output**: setting root to `src` produces `<out>/apps/airship-life-game/index.html`, and the
 *      package root is no longer a single-level `index.html`. The package root must be the entry itself,
 *      or `airship://<id>/index.html` has nothing to point at.
 *   2. `base: './'`. The default `/` writes `/assets/…` into the html — a drive-root-relative address;
 *      under the `airship://<id>` origin it points at the protocol root, and the protocol root only knows
 *      package-internal paths — 404 on load.
 *   3. One build per app. Putting six html entry points in one build lets Rollup extract React into a
 *      shared chunk, and the six packages would depend on each other; separate builds are what make
 *      "one package carries everything" true.
 *      The cost: React is copied six times and the installer grows slightly — paid by the workflow, not traded for size.
 *
 * Output lands in the system temp directory (AGENTS.md's local fact: intermediates never stay in the repo);
 * build-apps.mjs packs `<temp>/<id>.airship/` from it before anything enters `dist-apps/`.
 */

const SRC = resolve(import.meta.dirname, '..', 'src')
const APP_ID = process.env.AIRSHIP_APP_ID ?? ''
const APP_OUT = process.env.AIRSHIP_APP_OUT ?? ''

if (APP_ID === '') throw new Error('app.vite.config.ts must be called by code/build-apps.mjs: AIRSHIP_APP_ID is missing')
if (APP_OUT === '') throw new Error('app.vite.config.ts must be called by code/build-apps.mjs: AIRSHIP_APP_OUT is missing')

/**
 * Tailwind runs only for an app that declared @airship/components: the plugin would otherwise scan
 * and rewrite the CSS of an app still drawing its own controls, and its output would not be the
 * bytes that app was reviewed with. The declaration in that app's package.json is the opt-in.
 */
const appManifest = JSON.parse(
  readFileSync(resolve(SRC, 'apps', APP_ID, 'package.json'), 'utf8')
) as { devDependencies?: Record<string, string> }
const usesComponents = '@airship/components' in (appManifest.devDependencies ?? {})

export default defineConfig({
  root: resolve(SRC, 'apps', APP_ID),
  base: './',
  // The window identity the SDK host reads (see src/sdk/ui/host.tsx): injected at build time; under the dev server it is derived from the document URL instead
  define: { 'import.meta.env.AIRSHIP_APP_ID': JSON.stringify(APP_ID) },
  resolve: {
    // Same rule as the runtime side: two copies of react inside one package blow up the hooks immediately
    dedupe: ['react', 'react-dom', 'react/jsx-runtime']
  },
  plugins: [react(), ...(usesComponents ? [tailwindcss()] : []), airshipCspPlugin()],
  build: {
    outDir: APP_OUT,
    emptyOutDir: true,
    // A package is static files on disk; it needs no sourcemap — for debugging take the dev road and read the sources
    sourcemap: false,
    // One chunk per package is enough; splitting further only adds another layer of load-order dependency inside the package
    modulePreload: { polyfill: false }
  }
})
