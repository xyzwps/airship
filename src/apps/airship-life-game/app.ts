import type { AppMeta } from '@airship/app-kit'


export const app: AppMeta = {
  name: 'Airship Life Game',
  description: "Conway's Game of Life on 100 / 200 / 300 grids, classic patterns one click away, paint your own cells",
  // Touches neither settings nor files: so the UI has no counterintuitive "remember last picture"
  // (criterion: src/runtime/specs/runtime.md SH-015 — the runtime records no window state, and a config change must take effect immediately).
  flush: true,
  frameless: true,
  defaultWidth: 1000,
  defaultHeight: 720
}
