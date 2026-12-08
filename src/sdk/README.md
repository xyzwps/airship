# @airship/sdk

The surface an airship app faces: the host, the look, the CSP, tooling hooks and the test stand-in.

To write an airship app, your frontend code needs this one package only - the window chrome, theme application, spacing and placeholder are taken over by the host, and your component just draws its own content.

## Getting started

```tsx
// src/main.tsx (the whole entry is this one line)
import { createAirshipApp } from '@airship/sdk'
import { app } from './app.ts'
import App from './App.tsx'

createAirshipApp({ meta: app, component: App, icon: './icon.png' })
```

The `api` your component receives is the entire set of channels to the runtime, available wherever you need it. The bridge keeps only what the UI uses: paths, theme, settings, dialogs, backend calls, tray, notifications, log, window. Files and external programs are not on the bridge - when an app needs the disk or a program on this machine, it goes through the backend bundled with the package (Node side; the data directory reaches it via `AIRSHIP_DATA_DIR`). The runtime only starts and stops that process; it knows no tool by name. The only boundary left is identity: a window recognizes its own app and every impersonation is refused.

Interface language is Simplified Chinese and English, and the machinery is shared: `useDict(yourDictionaries)` gives you `t` / `tn` bound to the language the user picked (system detection until they override it in-app). The language switcher is drawn by your app in your own style: the SDK supplies the vocabulary (`LANG_MODES` / `LANG_MODE_LABEL` / `LANG_LABEL`) and `useLang().setMode` does the storing. Your app supplies one `{ en: {...}, zh: {...} }` dictionary; detection, per-app persistence and `<html lang>` are handled for you.

The theme picker is drawn the same way, from one shared table: `THEME_ORDER` lists the three modes and `THEME_LABEL[lang]` names them in the language on screen, so a translated settings row never carries an English option inside it. The host title bar is the one place that keeps the English tier: its whole sentence (`Theme: …, click to switch to …`) sits with Minimize / Restore / Close, which are host wording.

The title bar is the host's, with two ways in for your app: `TitlebarSlot` puts your own controls into the band next to the app name (SH-036), and `createAirshipApp({ …, customTitlebar: true })` leaves the whole strip to you (SH-037) - the host then draws no bar at all, so the strip, its colour and its height are yours, and so is the app glyph (read `./icon.png` yourself). `WindowControls` is exported for that shape: minimize / maximize-restore / close, with their host names and the maximized state, so a self-drawn bar does not keep a second copy of them. Everything else stays put: theme landing, `flush`, the placeholder.

Common exports: `createAirshipApp`, `useTheme`, `useDict` / `useLang`, `Titlebar` / `TitlebarSlot` / `WindowControls` / `IconButton` / `Glyph`, `AIRSHIP_CSP`.

## Subpath entries

- `@airship/sdk/styles.css` - the host stylesheet (this family of CSS variables is the one source of the palette);
- `@airship/sdk/testing` - `TestAirship` and `mountUi`, so component suites run in jsdom without a real runtime;
- `@airship/sdk/vite` - the CSP injection plugin for vite.

```tsx
import { TestAirship, mountUi } from '@airship/sdk/testing'

const fake = new TestAirship({ id: 'hello' })
const m = await mountUi(<MyApp api={fake.api} />, { fake })
```
