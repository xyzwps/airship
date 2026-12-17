import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

/**
 * Build config: only the main process.
 *
 * The runtime has no preload and no renderer of its own — an airship package is a
 * standard Electron app that brings its own main/preload/renderer. The runtime's main
 * process is a thin launcher: validate the package, unpack it, point userData at the
 * app's data directory, hook per-window taskbar identity, then load the app's main.
 */
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'main/index.ts') }
      }
    }
  }
})
