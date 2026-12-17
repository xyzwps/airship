# airship (0.5) architecture

## What changed from 0.4

0.4 shipped an SDK, a host DOM, a preload bridge (`window.airship`), an injected theme/i18n layer and a custom
scaffold. Apps could only be developed inside that frame. 0.5 removes all of it:

- **An airship app is a standard Electron app.** Its main process, preload, renderer and window chrome are its
  own. If `electron <dir>` runs it, airship can build and install it — no code changes, no SDK import, no
  airship-specific manifest in the source beyond an optional `platforms` list.
- **The builder is dumb on purpose.** It validates the app directory, copies it untouched into `<out>/<id>/`,
  and writes the projected `airship.json` manifest at that directory's root. There is no archive layer and no
  extraction: the installed app directory is the build output itself.
- **The runtime is a shared Electron install with a launcher.** It gives an app only what Electron itself cannot
  know: per-app identity, per-app `userData`, Windows taskbar grouping, and an optional screenshot hook. It
  launches the app's main entry straight from its installed directory. Everything else is the app's own Electron.

Removed from the public/developer surface on the `0.5.0-snapshot` branch: `@airship/sdk`, the
`create-airship-app` scaffold, the spec-book / `casecov` machinery, the 0.4 apps, the custom
`airship://` protocol, single-instance forwarding, the identity gate, public `backend.js`
conventions, and CSP injection. `@airship/app-kit`, `@airship/components` and
`@airship/textdecode` survive only as private in-repo shared code for our own apps — they are
not part of the external contract or published SDK.

## Packages

```
src/shared/contract   @airship/contract   shape rules shared by builder and runtime (one implementation)
src/shared/app-kit    @airship/app-kit    private app-side shell for our apps (renderer host, system theme/lang, IPC bridge, preload)
src/shared/components @airship/components private shared component library (Radix + Tailwind)
src/shared/textdecode @airship/textdecode private shared text decoding
src/cli               @airship/cli        `build` + `dev` + `installer` verbs, bin `airship`
src/runtime           @airship/runtime    shared runtime (Electron main only, no preload/renderer)
src/apps/<id>         explicit Electron app project (package.json with electron, @airship/cli, deps, build/start scripts)
```

- `@airship/contract` is the single source of truth for "what an app looks like": allowed manifest keys,
  schema version, app-id shape, platform ids, path safety, and `sourceAppProblems` (projecting the manifest
  from the app's own `package.json` + optional source `airship.json`). Both the builder and the runtime call
  the same compiled `dist/`, so there is no second copy to drift.
- `@airship/cli` exports `stageApp` (validates a runnable Electron app directory and stages it at
  `<out>/<id>/` with the projected manifest), `buildApp` (builds our React/Vite apps into `<app-dir>/dist`
  and stages them) and the NSIS installer builders.
- `@airship/app-kit` is private shared plumbing for our own apps only (React mount, preload bridge, settings,
  dialogs, backend process); it is never installed by external authors and `@airship/runtime` never imports it.
- `@airship/runtime` is private and not published to npm. Its packaged artifact (`release/airship-runtime-Setup-*`)
  contains only `app.asar` with the compiled `out/main/index.js`; no app code and no app directories.

Dependencies point downward: apps depend on `@airship/cli` / `@airship/app-kit` / shared app code, never on the
runtime; the runtime never imports or names an app; cli and runtime both read `@airship/contract`.

## App directory and manifest

A built airship app is simply a runnable Electron app directory (flattened files of the thing `electron <dir>`
launches) with one `airship.json` written by the builder at its root:

```json
{
  "schemaVersion": 1,
  "id": "my-app",
  "name": "My App",
  "version": "1.0.0",
  "platforms": ["windows"]
}
```

- `id` is the app's `package.json` `name` and must match `^[a-z][a-z0-9-]{0,31}$`; the same id names the
  installed directory, the data directory, the icon file and the taskbar AUMID.
- `name` comes from `productName` (fallback `name`), `version` from `package.json`.
- `platforms` is optional; the source app directory may carry an `airship.json` containing only `platforms`,
  which the builder projects into the full manifest. The runtime validates the manifest strictly (unknown
  fields rejected) and refuses to launch on a platform not listed.
- `icon.ico` is optional. When a multi-size 16~256 file sits at the app directory root it is reused as-is (there
  is no icon conversion anywhere in the pipeline) as the taskbar identity icon and the shortcut icon; an app
  without one still builds, runs and installs, falling back to Electron's / the runtime's default icon.
- `main` from `package.json` (default `index.js`) must stay inside the app directory and exist.
- Relative paths are checked with `isInsideAppPath`: no leading slash, no `..` segment, none of
  `< > : " | ? * % #`.

## Runtime startup

One app per launch, one process tree per app (no single-instance forwarding, no cross-app shared process).

1. Parse argv: one app directory path, optional `--shot <png>`, everything else is passed to the app. The
   dev-mode `electron src/runtime <app-dir>` leading runtime directory segment is dropped from the app's argv.
2. Read the app-root `airship.json`, validate it, check the platform gate. Failures print a readable reason and
   exit 1 (with `dialog.showErrorBox` when a GUI is available).
3. Before `app.whenReady`: set `app.setName(name)`, create `~/.airship/data/<id>/` and point
   `app.setPath('userData', ...)` at it. A standard app reading `app.getPath('userData')` lands in the per-app
   directory without knowing airship exists.
4. Flatten the optional app-root `icon.ico` to `~/.airship/icons/<id>.ico` (written only when bytes changed; a
   stale flattened copy is removed when a newer app has none).
5. Resolve the app directory's `package.json` `main` (inside the app dir, must be a file), rewrite
   `process.argv` to `[execPath, ...appArgs]`, set the Windows AUMID `dev.xyzwp.airship.<id>`.
6. `await import(pathToFileURL(mainPath).href)`. From here the app's own Electron code runs: it creates its
   `BrowserWindow`s, registers its own IPC, loads its own renderer. The runtime adds no DOM, no preload, no
   CSP, no theme, no menus.

Windows taskbar identity is applied through a `browser-window-created` hook (`setAppDetails` with the app's
AUMID, its `icons/<id>.ico` when the app carries `icon.ico`, and a relaunch command shaped like its shortcut:
`Airship Runtime.exe "<absolute app directory>"`). All apps execute under the shared `Airship Runtime.exe`, so
without this they would share one taskbar group. On other platforms the hook is a no-op.

### Known caveat

`app.getAppPath()` points at the runtime, not the installed app directory. Apps must locate their own files with
`__dirname` / `import.meta.url` (standard Electron practice when main is loaded from a known path). Allowing
`app.getAppPath()` to report the app directory would mean intercepting Electron internals; not done in 0.5.

## Data layout

One tree, `airshipHome()` = `AIRSHIP_HOME` or `~/.airship` (source: `src/runtime/main/paths.ts`):

```
~/.airship/
  runtime/            installed runtime (installer.nsh)
  runtime.json        marker written by the runtime at boot: { "version": "<app.getVersion()>" }
  apps/<id>/          installed app directory (installer/shop lays down the built files, including airship.json and icon.ico)
  data/<id>/          app userData (settings, cookies, caches, app files)
  icons/<id>.ico      flattened taskbar icon (only when the app carries icon.ico)
  staging/            shop download/install scratch space (app zips, runtime installer, self-update ready dir)
  logs/
```

Testing and screenshots should set `AIRSHIP_HOME` to a separate directory so verification never touches daily
data.

## Tap and Airship Shop

The tap is a git repository (default `git@github.com:xyzwps/airship-tap.git`; any mirror is just a different git
address) holding `apps.json` (JSON array of app entries: `id`, `name`, `description?`, `version`, `platforms?`,
`icon?`, `url`, `sha256`, `size`), `runtime.json` (`version`, `url`, `sha256`, `size`) and `icons/<id>.ico`.
`@airship/contract` owns the shapes (`tapAppsProblems`, `tapRuntimeProblems`, `tapEntryMatchProblems`,
`compareVersions`), called by both the release tooling and the shop. App assets are zip archives of the built app
directory at the archive root; the runtime asset is the NSIS installer.

`src/apps/airship-shop` is the client. Its backend (`backend.ts` → `backendCore.ts` + `tapOps.ts` +
`storeOps.ts` + `windowsOps.ts` + `download.ts`) shallow-clones/syncs the tap into the app's cache directory and
provides:

- **Install / upgrade**: download the entry's zip, verify size + SHA-256, extract into `staging/` with a zip-slip
  guard, validate `airship.json` against the entry (`manifestProblems` + `tapEntryMatchProblems`) and the
  `package.json` main entry, then swap into `apps/<id>/` (old dir renamed aside, removed after success). Desktop
  and Start Menu shortcuts (target `runtime/Airship Runtime.exe` with the app dir argument, app `icon.ico` when
  present) and the HKCU uninstall key `airship-<id>` mirror what the CLI NSIS app installer writes.
- **Uninstall**: removes the app directory, shortcuts, HKCU key and cached `icons/<id>.ico`; `data/<id>` is kept.
- **Launch**: starts `runtime/Airship Runtime.exe "<appDir>"` detached.
- **Self-update**: the same download/validate flow stages the new shop directory, then a detached PowerShell
  helper waits for the shop's processes to exit, swaps the directories and restarts the runtime on the new shop.
- **Runtime upgrade**: downloads + verifies the runtime installer from `runtime.json`, then a detached PowerShell
  helper waits for the shop to exit, runs the installer silently (`/S`) and reopens the shop via
  `runtime/Airship Runtime.exe`. Progress and errors are logged in `data/airship-shop/cache/*.log`.

The shop's own first install is the NSIS `airship-shop-Setup-<version>.exe` published next to its zip.

## Installers and distribution

- Runtime installer: per-user NSIS, installs to `~/.airship/runtime`, no admin, no shortcuts, uninstall entry
  only. It carries no apps.
- App installer (`airship installer <app-dir>`): per-user NSIS, lays the built app directory directly into
  `~/.airship/apps/<id>/`, creates Desktop + Start Menu shortcuts targeting the runtime's
  `Airship Runtime.exe` with that installed directory as the argument (plus its `icon.ico` when the app carries
  one), and checks the runtime exists at install time (`AIRSHIP_PATH` or `~/.airship/runtime`). A reinstall
  clears the install directory first so stale files from older builds do not linger. Uninstall leaves
  `data/<id>` alone.
- No code signing yet, so the first run is stopped once by SmartScreen.
- Tap releases (`.github/workflows/release.yml`, manual `workflow_dispatch`): calls the repo scripts and binaries
  directly (`just` is only a local-dev entry point and is not installed on runners). Publishes `@airship/contract`
  and `@airship/cli` to npm when their version is not on the registry yet (`publish-missing.mjs`), builds the
  runtime and all apps (`electron-vite` / `electron-builder` / `@airship/cli build` / `make-release.mjs`), creates
  GitHub Releases tagged `runtime-v<version>` and `app-<id>-v<version>` (assets: the runtime installer, each app's
  `<id>-<version>.zip` + `.sha256`, plus the shop's NSIS setup; existing tags are skipped and never overwritten),
  then merges `release/tap-payload/` into the tap repository with `make-release.mjs merge-tap` and pushes it with
  the `TAP_PUSH_TOKEN` PAT. Secrets: `NPM_TOKEN`, `TAP_PUSH_TOKEN`. GitHub Immutable Releases should be enabled on
  the repository so published release assets cannot be replaced.

## Screenshot mode

`Airship Runtime.exe --shot <png> <app-dir>` is a verification hook, not a user-facing feature: after the first
window's `did-finish-load` (or `did-fail-load`) it waits 1.5s for a painted frame, captures the page to PNG, and
quits. `just shot <id>` builds the runtime and all apps into `dist-apps/`, runs this against `<id>`'s staged
directory (optional isolated `AIRSHIP_HOME`) and leaves the PNG in `shots/` (not committed).

## Tests

Vitest suites cover the contract shape rules, the builder's staging copies/manifest projection/refusals, the
installer script generation and manifest reading, and the runtime's manifest reading / taskbar-icon sync /
path-escape refusal. The end-to-end proof is the sample app: build it, launch it via the runtime, confirm the
window renders and `app.getPath('userData')` resolves to `data/<id>` (`just shot`).
