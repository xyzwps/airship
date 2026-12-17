# airship (0.5) architecture

## What changed from 0.4

0.4 shipped an SDK, a host DOM, a preload bridge (`window.airship`), an injected theme/i18n layer and a custom
scaffold. Apps could only be developed inside that frame. 0.5 removes all of it:

- **An airship app is a standard Electron app.** Its main process, preload, renderer and window chrome are its
  own. If `electron <dir>` runs it, airship can pack it — no code changes, no SDK import, no airship-specific
  manifest in the source beyond an optional `platforms` list.
- **The packer is dumb on purpose.** It validates the app directory, projects the archive-root manifest,
  keeps an `icon.ico` at the app root if the app carries one, and zips everything else untouched.
- **The runtime is a shared Electron install with a launcher.** It gives an app only what Electron itself cannot
  know: per-app identity, per-app `userData`, a stable unpack location, Windows taskbar grouping, and an
  optional screenshot hook. Everything else is the app's own Electron.

Removed from the public/developer surface on the `0.5.0-snapshot` branch: `@airship/sdk`, the
`create-airship-app` scaffold, the spec-book / `casecov` machinery, the 0.4 apps, the custom
`airship://` protocol, single-instance forwarding, the identity gate, public `backend.js`
conventions, and CSP injection. `@airship/app-kit`, `@airship/components` and
`@airship/textdecode` survive only as private in-repo shared code for our own apps — they are
not part of the external contract or published SDK.

## Packages

```
src/shared/contract   @airship/contract   shape rules shared by packer and runtime (one implementation)
src/shared/app-kit    @airship/app-kit    private app-side shell for our apps (renderer host, system theme/lang, IPC bridge, preload)
src/shared/components @airship/components private shared component library (Radix + Tailwind)
src/shared/textdecode @airship/textdecode private shared text decoding
src/cli               @airship/cli        `pack` + `build` + `installer` verbs, bin `airship`
src/runtime           @airship/runtime    shared runtime (Electron main only, no preload/renderer)
src/apps/<id>         explicit Electron app project (package.json with electron, @airship/cli, deps, build/start scripts)
```

- `@airship/contract` is the single source of truth for "what a package looks like": allowed manifest keys,
  schema version, app-id shape, platform ids, path safety, and `sourceAppProblems` (projecting the archive
  manifest from the app's own `package.json` + optional source `airship.json`). Both the packer and the runtime
  call the same compiled `dist/`, so there is no second copy to drift.
- `@airship/cli` exports `packApp` (used by `npx @airship/cli pack`), `buildApp` (builds our React/Vite apps
  into `<app-dir>/dist` and packs them) and the NSIS installer builders.
- `@airship/app-kit` is private shared plumbing for our own apps only (React mount, preload bridge, settings,
  dialogs, backend process); it is never installed by external authors and `@airship/runtime` never imports it.
- `@airship/runtime` is private and not published to npm. Its packaged artifact (`release/airship-runtime-Setup-*`)
  contains only `app.asar` with the compiled `out/main/index.js`; no app code and no package archives.

Dependencies point downward: apps depend on `@airship/cli` / `@airship/app-kit` / shared app code, never on the
runtime; the runtime never imports or names an app; cli and runtime both read `@airship/contract`.

## Package format

`<id>.airship` is a zip archive whose entries are exactly the files of a runnable Electron app directory
(flattened, forward-slash package-relative paths), plus one archive-root `airship.json` written by the packer:

```json
{
  "schemaVersion": 1,
  "id": "my-app",
  "name": "My App",
  "version": "1.0.0",
  "platforms": ["windows"]
}
```

- `id` is the app's `package.json` `name` and must match `^[a-z][a-z0-9-]{0,31}$`; the same id names the archive,
  the data directory, the icon file and the taskbar AUMID.
- `name` comes from `productName` (fallback `name`), `version` from `package.json`.
- `platforms` is optional; the source app directory may carry an `airship.json` containing only `platforms`,
  which the packer projects into the full manifest. The runtime validates the archive manifest strictly
  (unknown fields rejected) and refuses to launch on a platform not listed.
- `icon.ico` is optional. When a multi-size 16~256 file sits at the app directory root it is reused as-is (there
  is no icon conversion anywhere in the pipeline) as the taskbar identity icon and the shortcut icon; an app
  without one still packs, runs and installs, falling back to Electron's / the runtime's default icon.
- `main` from `package.json` (default `index.js`) must stay inside the app directory and exist.
- Entry paths are checked with `isInsidePackagePath` at pack time and again at extraction: no leading slash, no
  `..` segment, none of `< > : " | ? * % #`.

## Runtime startup

One package per launch, one process tree per app (no single-instance forwarding, no cross-app shared process).

1. Parse argv: one `.airship` path, optional `--shot <png>`, everything else is passed to the app. The dev-mode
   `electron src/runtime <archive>` prefix directory is dropped from the app's argv.
2. Read only `airship.json` out of the archive, validate it, check the platform gate. Failures print a readable
   reason and exit 1 (with `dialog.showErrorBox` when a GUI is available).
3. Before `app.whenReady`: set `app.setName(name)`, create `~/.airship/data/<id>/` and point
   `app.setPath('userData', ...)` at it. A standard app reading `app.getPath('userData')` lands in the per-app
   directory without knowing airship exists.
4. Unpack to `~/.airship/apps/<id>/app`. Reuse is decided by a stamp file containing the archive's
   `size + mtimeMs + id + version`. Extraction goes to `app.tmp-*` and is swapped into place; the old directory
   is moved aside and restored if the swap fails, so a broken archive never leaves a half-extracted app that
   looks ready.
5. Flatten `icon.ico` to `~/.airship/icons/<id>.ico` when the package carries one (written only when bytes
   changed; a stale flattened copy is removed when a new package has none).
6. Resolve the extracted `package.json` `main` (inside the app dir, must be a file), rewrite `process.argv` to
   `[execPath, ...appArgs]`, set the Windows AUMID `dev.xyzwp.airship.<id>`.
7. `await import(pathToFileURL(mainPath).href)`. From here the app's own Electron code runs: it creates its
   `BrowserWindow`s, registers its own IPC, loads its own renderer. The runtime adds no DOM, no preload, no
   CSP, no theme, no menus.

Windows taskbar identity is applied through a `browser-window-created` hook (`setAppDetails` with the app's
AUMID, its `icons/<id>.ico` when the package carries `icon.ico`, and a relaunch command shaped like its shortcut).
All apps execute under the shared
`Airship Runtime.exe`, so without this they would share one taskbar group. On other platforms the hook is a no-op.

### Known caveat

`app.getAppPath()` points at the runtime, not the unpacked app. Apps must locate their own files with
`__dirname` / `import.meta.url` (standard Electron practice when main is loaded from a known path). Allowing
`app.getAppPath()` to report the app directory would mean intercepting Electron internals; not done in 0.5.

## Data layout

One tree, `airshipHome()` = `AIRSHIP_HOME` or `~/.airship` (source: `src/runtime/main/paths.ts`):

```
~/.airship/
  runtime/            installed runtime (installer.nsh)
  apps/<id>/<id>.airship   installed package (installer)
  apps/<id>/icon.ico       copied shell icon (installer, only when the package carries one)
  apps/<id>/app/           unpacked app directory (runtime)
  apps/<id>/app.stamp.json extraction reuse stamp
  data/<id>/               app userData (settings, cookies, caches, app files)
  icons/<id>.ico           flattened taskbar icon (only when the package carries icon.ico)
  logs/
```

Testing and screenshots should set `AIRSHIP_HOME` to a separate directory so verification never touches daily
data.

## Installers and distribution

- Runtime installer: per-user NSIS, installs to `~/.airship/runtime`, no admin, no shortcuts, uninstall entry
  only. It carries no packages.
- App installer (`airship installer <pkg.airship>`): per-user NSIS, installs the package to
  `~/.airship/apps/<id>/`, creates Desktop + Start Menu shortcuts targeting the runtime's `Airship Runtime.exe` with the
  archive path (plus its `icon.ico` when the package carries one), and checks the runtime exists at install time (`AIRSHIP_PATH` or
  `~/.airship/runtime`). Uninstall leaves `data/<id>` alone.
- No code signing yet, so the first run is stopped once by SmartScreen.

## Screenshot mode

`Airship Runtime.exe --shot <png> <archive>` is a verification hook, not a user-facing feature: after the first window's
`did-finish-load` (or `did-fail-load`) it waits 1.5s for a painted frame, captures the page to PNG, and quits.
`just shot <id>` builds the runtime and the sample package, runs this against an isolated `AIRSHIP_HOME`
(optional) and leaves the PNG in `shots/` (not committed).

## Tests

Vitest suites cover the contract shape rules, the packer's output and refusals, and the runtime's archive
reading / extraction / reuse / path-escape refusal. The end-to-end proof is the sample app: pack it, launch it
via the runtime, confirm the window renders and `app.getPath('userData')` resolves to `data/<id>` (`just shot`).
