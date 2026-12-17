# @airship/cli

Builds a standard Electron app into an installable app directory and wraps that directory
into a per-user installer.

```
npx @airship/cli build [app-dir] [--out <dir>]
npx @airship/cli dev [app-dir]
npx @airship/cli installer <app-dir> [--out <dir>] [--makensis <path>] [--publisher <name>]
```

- **`build`** is for our React app projects (main.tsx + main.ts + optional backend.ts, importing
  `@airship/app-kit`): it builds the renderer with Vite, bundles main/preload/backend with
  esbuild into `<app-dir>/dist` (a runnable Electron app directory), then stages that directory
  at `<out>/<id>/` with the projected `airship.json` manifest. An app directory without `main.tsx`
  is validated and staged as-is; if it declares no runtime `dependencies`, `node_modules` (and
  `dist/`, `.git`) are left out of the staged copy.
- **`dev`** runs a React app project with a Vite dev server for the renderer (HMR), watched esbuild
  bundles for main/preload/backend and an Electron process pointed at the dev server (restarts on
  main/preload/backend rebuild). A plain Electron app directory without `main.tsx` is launched directly.
- **`installer`** takes a built app directory (it must contain `airship.json` at its root) and
  wraps it into `<out>/<id>-Setup-<version>.exe`; the installer lays the directory directly into
  `~/.airship/apps/<id>/`.
- **`id`** is the app's `package.json` `name` (`^[a-z][a-z0-9-]{0,31}$`); display name is
  `productName` (fallback `name`).
- **`icon.ico`** at the app directory root is optional — when present it is reused as the
  taskbar/shortcut icon, moved as-is, never converted; without it the build still succeeds.
- **`airship.json`** in the app directory is optional and only carries `{ "platforms": [...] }`
  (`windows` / `macos` / `linux`; omitted = all platforms). The build output's `airship.json` is the
  full manifest projected by the builder.
- Output of `build` is `<out>/<id>/`: the runnable app directory plus the projected `airship.json`.
  There is no archive and no runtime unpacking — the installed app directory is the build output.
