import type { AppMeta } from '@airship/app-kit'


/**
 * Albedo: an SVG editing workbench.
 *
 * The manifest states only this app's own facts:
 *   canvas autosave, language, grid/snap and recent fonts live in this app's own namespace;
 *   importing SVG / underlay images / local fonts goes through dialogs; exporting SVG/PNG and the
 *   font copies write to disk;
 *   "Copy SVG" and "Copy path d" use the clipboard.
 * Everything is computed locally; no external program is touched.
 */
export const app: AppMeta = {
  name: 'Airship SVG Editor',
  description: 'SVG editing workbench: shapes and a path command stack, boolean ops, snapping, underlay tracing, SVG/PNG export',

  flush: true,
  defaultWidth: 1440,
  defaultHeight: 900
}
