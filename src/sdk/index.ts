/**
 * airship SDK - the only surface an app is supposed to import.
 *
 * An airship package is one self-owned html document, and everything it gets from the host
 * comes from here:
 *
 *   createAirshipApp({ meta, component, icon })   mount into its own document (title bar, theme, spacing, placeholder)
 *   useTheme() · useLang() · useDict()   the host's look - an app never picks its own palette or language machinery;
 *                                        language switchers are drawn by each app from the exported vocabulary constants
 *   IconButton · Titlebar · TitlebarSlot        the slot is the app's own band in the title bar (SH-036)
 *   WindowControls                              the three window buttons, for an app that draws the whole bar (SH-037)
 *   markPerf() · useAppAutotest()                 verification tooling: timing marks and auto-import
 *   renderTrayIcon()                              how the tray badge bitmap is produced
 *   AIRSHIP_CSP                                   that one CSP line in the entry html
 *
 * **Apps must not import anything under `src/runtime/`** (AP-013 guards this).
 * The reason the line is drawn here: a package has to leave this repository and run inside a
 * different runtime, and the moment an app reaches into the runtime's implementation,
 * "the package owns itself" is false.
 *
 * The contract itself (what can be called, what comes back) lives in `@airship/contract`; the SDK only
 * **wires it to the UI**. Both sides are in this repository today, and when the SDK is published on its
 * own, this layer is the artifact.
 */

export { createAirshipApp, AirshipRoot, type AirshipAppOptions } from './ui/host.tsx'
export { createAirshipApi } from './api.ts'
export { Titlebar, WindowControls } from './ui/Titlebar.tsx'
export { TitlebarSlot } from './ui/titlebarSlot.tsx'
export { IconButton, Glyph, type IconName } from './ui/IconButton.tsx'
export { useTheme, THEME_ORDER, THEME_LABEL, nextThemeMode, type ThemeMode } from './ui/theme.ts'
export {
  useLang,
  useDict,
  t,
  tn,
  pickLang,
  langFromLocale,
  systemLang,
  LANG_MODES,
  LANG_MODE_LABEL,
  LANG_LABEL,
  LANG_SETTINGS_KEY,
  type Lang,
  type LangMode,
  type Dict
} from './ui/lang.tsx'
export { markPerf, shotCtl, isShotMode, nextFrame, useReportShotReady } from './shot.ts'
export { useAppAutotest } from './autotest.ts'
export { renderTrayIcon } from './ui/trayIcon.ts'
export { AIRSHIP_CSP } from './csp.ts'
