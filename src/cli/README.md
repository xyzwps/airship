# @airship/cli

Packs a standard Electron app into an airship package and wraps the package into a
per-user installer.

```
npx @airship/cli pack [app-dir] [--out <dir>]
npx @airship/cli build [app-dir] [--out <dir>]
npx @airship/cli dev [app-dir]
npx @airship/cli installer <package.airship> [--out <dir>] [--makensis <path>] [--publisher <name>]
```

- **Input of `pack`** is a runnable Electron app directory — package.json (`name`, `version`,
  `main`) + built main/preload/renderer + the production `node_modules` it needs (the
  directory `electron <dir>` launches). The packer runs no framework build and touches no
  app code.
- **`build`** is for our React app projects (main.tsx + main.ts + optional backend.ts, importing
  `@airship/app-kit`): it builds the renderer with Vite, bundles main/preload/backend with
  esbuild into `<app-dir>/dist` (a runnable Electron app directory), then packs that directory.
  An app directory without `main.tsx` is packed as-is; if it declares no runtime `dependencies`,
  `build` first copies it to `dist/` without `node_modules` (workspace dev links) and packs that copy.
- **`dev`** runs a React app project with a Vite dev server for the renderer (HMR), watched esbuild
  bundles for main/preload/backend and an Electron process pointed at the dev server (restarts on
  main/preload/backend rebuild). A plain Electron app directory without `main.tsx` is launched directly.
- **`id`** is the app's `package.json` `name` (`^[a-z][a-z0-9-]{0,31}$`); display name is
  `productName` (fallback `name`).
- **`icon.ico`** at the app directory root is optional — when present it is reused as the
  taskbar/shortcut icon, moved as-is, never converted; without it the pack still succeeds.
- **`airship.json`** in the app directory is optional and only carries `{ "platforms": [...] }`
  (`windows` / `macos` / `linux`; omitted = all platforms).
- Output is `<out>/<id>.airship` = zip of the app directory + the projected archive-root
  `airship.json` manifest.
