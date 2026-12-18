# @fluyt/cli

Builds a standard Electron app into an installable app directory (`~/.fluyt/apps/<id>/`
once installed by Fluyt Shop).

```
npx @fluyt/cli build [app-dir] [--out <dir>]
npx @fluyt/cli dev [app-dir]
```

- **`build`** is for our React app projects (main.tsx + main.ts + optional backend.ts, importing
  `@fluyt/app-kit`): it builds the renderer with Vite, bundles main/preload/backend with
  esbuild into `<app-dir>/dist` (a runnable Electron app directory), then stages that directory
  at `<out>/<id>/` with the projected `fluyt.json` manifest. An app directory without `main.tsx`
  is validated and staged as-is; if it declares no runtime `dependencies`, `node_modules` (and
  `dist/`, `.git`) are left out of the staged copy.
- **`dev`** runs a React app project with a Vite dev server for the renderer (HMR), watched esbuild
  bundles for main/preload/backend and an Electron process pointed at the dev server (restarts on
  main/preload/backend rebuild). A plain Electron app directory without `main.tsx` is launched directly.
- **`id`** is the app's `package.json` `name` (`^[a-z][a-z0-9-]{0,31}$`); display name is
  `productName` (fallback `name`).
- **`icon.ico`** (Windows taskbar/shortcut) and **`icon.png`** (Linux desktop launcher) at the
  app directory root are optional — when present they are reused as-is, never converted; without
  them the build still succeeds.
- **`fluyt.json`** in the app directory is optional and only carries `{ "platforms": [...] }`
  (`windows` / `macos` / `linux`; omitted = all platforms). The build output's `fluyt.json` is the
  full manifest projected by the builder.
- Output of `build` is `<out>/<id>/`: the runnable app directory plus the projected `fluyt.json`.
  There is no archive and no runtime unpacking — the installed app directory is the build output.
