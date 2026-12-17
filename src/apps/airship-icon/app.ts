import type { AppMeta } from '@airship/app-kit'


/**
 * App manifest: everything about this app's outward shape.
 *
 * Only "facts about this app itself". Fields like `iconPath`, `order`, or "remember the last size"
 * were all rejected — the icon is the one file at the package root, and ordering is the runtime's
 * lexicographic business (criteria: src/apps/specs/app-model.md).
 */
export const app: AppMeta = {
  name: 'Airship Icon Helper',
  description: 'One SVG in, standard Electron icons out: icon.ico, icon.icns and a 512 px icon.png',
  // dialog asks for targets and picks files; reading the SVG and writing both outputs go to the bundled backend (the target comes from saveFile)
  frameless: true,
  defaultWidth: 720,
  defaultHeight: 780
}
