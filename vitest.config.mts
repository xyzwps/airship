import { defineConfig } from 'vitest/config'

// Unit tests live under src/*/tests; apps are self-contained Electron apps, not vitest suites.
export default defineConfig({
  test: {
    exclude: ['**/node_modules/**', '**/dist/**', 'src/apps/**']
  }
})
