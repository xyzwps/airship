import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

// Each area is a package (npm workspaces links them into node_modules), so there is no
// alias table here: specifiers like `@airship/contract` and `@airship/sdk` are resolved by
// node itself — exactly what an external author sees after installing the published packages.
// This build config lives in the runtime package: the src root is one level up, while the
// output out/ and the assets/ live inside this package.
const RUNTIME = resolve(__dirname)
// react and react-dom must exist as one instance: once workspace symlinks land in
// node_modules, rollup's commonjs interop wraps react twice as two modules (the symptom is
// useState reading null). dedupe is the fix — do not remove it as "looks redundant".
const DEDUPE = ['react', 'react-dom', 'react/jsx-runtime']

/**
 * Build config: **only two targets, main and preload**.
 *
 * The runtime has no document of its own — app windows load each package's own index.html
 * (built per app by the packer, see code/build-apps.mjs), so there is no renderer target
 * here, and the output must not contain out/renderer (code/verify-installer.mjs pins that negative).
 *
 * dev needs an HMR server for the app documents and uses a separate
 * electron.vite.dev.config.ts: it inherits this file's main/preload and adds a renderer
 * that serves dev only. The two files are split because electron-vite validates the
 * renderer entry at configResolved — "no renderer at compile time, renderer in dev"
 * cannot be expressed in one config.
 */
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { dedupe: DEDUPE },
    build: {
      rollupOptions: {
        input: { index: resolve(RUNTIME, 'main/index.ts') }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { dedupe: DEDUPE },
    build: {
      rollupOptions: {
        input: { index: resolve(RUNTIME, 'preload/index.ts') }
      }
    }
  }
})