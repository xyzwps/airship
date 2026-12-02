import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { airshipCspPlugin } from '@airship/sdk/vite'
import compile from './electron.vite.config.ts'

// dev-only config: inherits main/preload from the build config and adds a renderer.
// This renderer **only runs the HMR server and never participates in compilation** —
// `just compile` uses electron.vite.config.ts (no renderer); the runtime output contains no app code.
const SRC = resolve(__dirname, '..')
const APPS = resolve(SRC, 'apps')
const DEDUPE = ['react', 'react-dom', 'react/jsx-runtime']

// The render root stays src: in dev the app window's document URL is
// <devUrl>/apps/<id>/index.html — that full URL is placed into AIRSHIP_DEV_URL by the just
// recipe; the runtime no longer assembles it. host is pinned to 127.0.0.1 and the port to
// 5173 with no silent fallback: the URL in the justfile is written against them.
// Entries are listed per app (directories without index.html, like specs/tests, do not count).
const appEntries = Object.fromEntries(
  readdirSync(APPS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(resolve(APPS, d.name, 'index.html')))
    .map((d) => [d.name, resolve(APPS, d.name, 'index.html')])
)

export default defineConfig({
  ...compile,
  renderer: {
    root: SRC,
    server: { host: '127.0.0.1', port: 5173, strictPort: true },
    resolve: { dedupe: DEDUPE },
    // tailwindcss is inert for an app whose CSS never imports it, so one line covers the whole dev
    // server: apps that use @airship/components get their utilities compiled from the shared entry.
    plugins: [react(), tailwindcss(), airshipCspPlugin()],
    build: {
      rollupOptions: { input: appEntries }
    }
  }
})