# fluyt (0.5) architecture

## What changed from 0.4

0.4 shipped an SDK, a host DOM, a preload bridge (`window.fluyt`), an injected theme/i18n layer and a custom
scaffold. Apps could only be developed inside that frame. 0.5 removes all of it:

- **An fluyt app is a standard Electron app.** Its main process, preload, renderer and window chrome are its
  own. If `electron <dir>` runs it, fluyt can build and install it — no code changes, no SDK import, no
  fluyt-specific manifest in the source beyond an optional `platforms` list.
- **The builder is dumb on purpose.** It validates the app directory, copies it untouched into `<out>/<id>/`,
  and writes the projected `fluyt.json` manifest at that directory's root. There is no archive layer and no
  extraction: the installed app directory is the build output itself.
- **The runtime is a shared Electron install with a launcher.** It gives an app only what Electron itself cannot
  know: per-app identity, per-app `userData`, Windows taskbar grouping / Linux desktop name, and an optional screenshot hook. It
  launches the app's main entry straight from its installed directory. Everything else is the app's own Electron.

Removed from the public/developer surface on the `0.5.0-snapshot` branch: `fluyt-sdk`, the
`create-fluyt-app` scaffold, the spec-book / `casecov` machinery, the 0.4 apps, the custom
`fluyt://` protocol, single-instance forwarding, the identity gate, public `backend.js`
conventions, and CSP injection. `@fluyt/app-kit`, `@fluyt/components` and
`@fluyt/textdecode` survive only as private in-repo shared code for our own apps — they are
not part of the external contract or published SDK.

## Packages

```
src/shared/contract   @fluyt/contract   shape rules shared by builder and runtime (one implementation)
src/shared/app-kit    @fluyt/app-kit    private app-side shell for our apps (renderer host, system theme/lang, IPC bridge, preload)
src/shared/components @fluyt/components private shared component library (Radix + Tailwind)
src/shared/textdecode @fluyt/textdecode private shared text decoding
src/cli               @fluyt/cli        `build` + `dev` verbs, bin `fluyt`
src/runtime           @fluyt/runtime    shared runtime (Electron main only, no preload/renderer)
src/apps/<id>         explicit Electron app project (package.json with electron, @fluyt/cli, deps, build/start scripts)
```

- `@fluyt/contract` is the single source of truth for "what an app looks like": allowed manifest keys,
  schema version, app-id shape, platform ids, path safety, and `sourceAppProblems` (projecting the manifest
  from the app's own `package.json` + optional source `fluyt.json`). Both the builder and the runtime call
  the same compiled `dist/`, so there is no second copy to drift.
- `@fluyt/cli` exports `stageApp` (validates a runnable Electron app directory and stages it at
  `<out>/<id>/` with the projected manifest), `buildApp` (builds our React/Vite apps into `<app-dir>/dist`
  and stages them) and `devApp`.
- `@fluyt/app-kit` is private shared plumbing for our own apps only (React mount, preload bridge, settings,
  dialogs, backend process); it is never installed by external authors and `@fluyt/runtime` never imports it.
- `@fluyt/runtime` is private and not published to npm. Its packaged artifacts
  (`release/fluyt-runtime-Setup-*.exe` on Windows, `release/fluyt-runtime_<debian-version>_amd64.deb` on
  Linux) contain only `app.asar` with the compiled `out/main/index.js` inside `resources/`. The Windows
  package also carries the built `fluyt-shop` directory next to the runtime as a first-install payload: the
  installer moves it into `~/.fluyt/apps/fluyt-shop` (keeping an existing Shop) and removes the payload from
  the runtime directory. The Linux `.deb` installs the runtime under `/opt/fluyt`, provides
  `/usr/bin/fluyt-runtime` and a `/usr/bin/fluyt-shop` bootstrap wrapper (which seeds
  `/usr/share/fluyt/fluyt-shop` into `~/.fluyt/apps/fluyt-shop` on first launch, keeping an existing Shop),
  and ships `/usr/share/applications/fluyt-fluyt-shop.desktop`. The runtime process itself never imports or
  names an app.

Dependencies point downward: apps depend on `@fluyt/cli` / `@fluyt/app-kit` / shared app code, never on the
runtime; the runtime never imports or names an app; cli and runtime both read `@fluyt/contract`.

## App directory and manifest

A built fluyt app is simply a runnable Electron app directory (flattened files of the thing `electron <dir>`
launches) with one `fluyt.json` written by the builder at its root:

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
- `platforms` is optional; the source app directory may carry an `fluyt.json` containing only `platforms`,
  which the builder projects into the full manifest. The runtime validates the manifest strictly (unknown
  fields rejected) and refuses to launch on a platform not listed.
- `icon.ico` is optional. When a multi-size 16~256 file sits at the app directory root it is reused as-is (there
  is no icon conversion anywhere in the pipeline) as the Windows taskbar identity icon and shortcut icon; an
  app without one still builds, runs and installs, falling back to Electron's / the runtime's default icon.
- `icon.png` is the optional Linux counterpart at the app directory root (512×512 general practice). It is
  reused as-is for `.desktop` launchers and flattened by the runtime to `~/.fluyt/icons/<id>.png`.
- `main` from `package.json` (default `index.js`) must stay inside the app directory and exist.
- Relative paths are checked with `isInsideAppPath`: no leading slash, no `..` segment, none of
  `< > : " | ? * % #`.

## Runtime startup

One app per launch, one process tree per app (no single-instance forwarding, no cross-app shared process).

1. Parse argv: one app directory path, optional `--shot <png>`, everything else is passed to the app. The
   dev-mode `electron src/runtime <app-dir>` leading runtime directory segment is dropped from the app's argv.
2. Read the app-root `fluyt.json`, validate it, check the platform gate. Failures print a readable reason and
   exit 1 (with `dialog.showErrorBox` when a GUI is available).
3. Before `app.whenReady`: set `app.setName(name)`, create `~/.fluyt/data/<id>/` and point
   `app.setPath('userData', ...)` at it. A standard app reading `app.getPath('userData')` lands in the per-app
   directory without knowing fluyt exists.
4. Flatten the optional app-root `icon.ico` to `~/.fluyt/icons/<id>.ico` (Windows) and `icon.png` to
   `~/.fluyt/icons/<id>.png` (Linux), each written only when bytes changed; a stale flattened copy is removed
   when a newer app has none.
5. Resolve the app directory's `package.json` `main` (inside the app dir, must be a file), rewrite
   `process.argv` to `[execPath, ...appArgs]`, set the Windows AUMID `dev.xyzwp.fluyt.<id>` and on Linux the
   desktop file name `fluyt-<id>.desktop`.
6. `await import(pathToFileURL(mainPath).href)`. From here the app's own Electron code runs: it creates its
   `BrowserWindow`s, registers its own IPC, loads its own renderer. The runtime adds no DOM, no preload, no
   CSP, no theme, no menus.

Windows taskbar identity is applied through a `browser-window-created` hook (`setAppDetails` with the app's
AUMID, its `icons/<id>.ico` when the app carries `icon.ico`, and a relaunch command shaped like its shortcut:
`Fluyt Runtime.exe "<absolute app directory>"`). All apps execute under the shared `Fluyt Runtime.exe`, so
without this they would share one taskbar group. On Linux the runtime sets Electron's desktop name to the
`.desktop` file written by the installer/shop so window and launcher grouping match. On macOS the hook is a
no-op.

### Known caveat

`app.getAppPath()` points at the runtime, not the installed app directory. Apps must locate their own files with
`__dirname` / `import.meta.url` (standard Electron practice when main is loaded from a known path). Allowing
`app.getAppPath()` to report the app directory would mean intercepting Electron internals; not done in 0.5.

## Data layout

One tree, `fluytHome()` = `FLUYT_HOME` or `~/.fluyt` (source: `src/runtime/main/paths.ts`):

```
~/.fluyt/
  runtime/            Windows installed runtime (installer.nsh); Linux uses the system .deb (/opt/fluyt)
  runtime.json        marker written by the runtime at boot: { "version": "<app.getVersion()>" }
  apps/<id>/          installed app directory (Windows installer / Linux Shop launcher seeds Fluyt Shop; Shop lays down other apps; includes fluyt.json)
  data/<id>/          app userData (settings, cookies, caches, app files)
  icons/<id>.ico      flattened Windows taskbar icon (only when the app carries icon.ico)
  icons/<id>.png      flattened Linux desktop icon (only when the app carries icon.png)
  staging/            shop download/install scratch space (app zips, runtime .deb/installer, self-update ready dir)
  logs/
```

On Linux the runtime itself is system-level: `/opt/fluyt` with `/usr/bin/fluyt-runtime`, while per-user apps,
data, icons and `runtime.json` stay in `~/.fluyt`. Testing and screenshots should set `FLUYT_HOME` to a
separate directory so verification never touches daily data.

## Tap and Fluyt Shop

The tap is a git repository (default `git@github.com:xyzwps/fluyt-tap.git`; any mirror is just a different git
address) holding `apps.json` (JSON array of app entries: `id`, `name`, `description?`, `version`, `platforms?`,
`icon?`, `url`, `sha256`, `size`), `runtime.json` (`version`, `assets` keyed by platform with `url`/`sha256`/`size`)
and `icons/<id>.ico`. `@fluyt/contract` owns the shapes (`tapAppsProblems`, `tapRuntimeProblems`,
`runtimeAssetFor`, `tapEntryMatchProblems`, `compareVersions`), called by both the release tooling and the shop.
App assets are zip archives of the built app directory at the archive root (cross-platform); the runtime asset is
the NSIS installer on Windows and the system `.deb` package on Linux (`fluyt-runtime_<debian-version>_amd64.deb`;
semver prereleases use `~`, e.g. `0.5.0-rc1` is `0.5.0~rc1`).

`src/apps/fluyt-shop` is the client. Its backend (`backend.ts` → `backendCore.ts` + `tapOps.ts` +
`storeOps.ts` + `windowsOps.ts` + `linuxOps.ts` + `download.ts`) shallow-clones/syncs the tap into the app's cache
directory and provides:

- **Install / upgrade**: download the entry's zip, verify size + SHA-256, extract into `staging/` with a zip-slip
  guard, validate `fluyt.json` against the entry (`manifestProblems` + `tapEntryMatchProblems`) and the
  `package.json` main entry, then swap into `apps/<id>/` (old dir renamed aside, removed after success). Desktop
  and Start Menu shortcuts (Windows: target `runtime/Fluyt Runtime.exe` with the app dir argument, app `icon.ico`
  when present, HKCU uninstall key `fluyt-<id>`) or freedesktop `.desktop` launchers in
  `~/.local/share/applications` and the desktop dir (Linux: `Exec` is `/usr/bin/fluyt-runtime "<appDir>"`, app
  `icon.png` when present).
- **Uninstall**: removes the app directory, shortcuts/launchers and cached `icons/<id>.ico`/`.png`; `data/<id>` is kept.
- **Launch**: starts `runtime/Fluyt Runtime.exe "<appDir>"` (Windows) or `/usr/bin/fluyt-runtime "<appDir>"` (Linux)
  detached.
- **Self-update**: the same download/validate flow stages the new shop directory, then a detached helper
  (PowerShell on Windows, bash on Linux) waits for the shop's processes to exit, swaps the directories and
  restarts the runtime on the new shop.
- **Runtime upgrade**: downloads + verifies the platform asset from `runtime.json`, then a detached helper waits
  for the shop to exit and either runs the NSIS installer silently (`/S`) or installs the verified `.deb` through
  `pkexec dpkg -i` (asks for system authorization; polkit / `pkexec` is required), then reopens the shop via the
  runtime. Progress and errors are logged in `data/fluyt-shop/cache/*.log`.

Fluyt Shop is seeded from the runtime package: on Windows the installer moves the bundled Shop directory into
`~/.fluyt/apps/fluyt-shop` and creates its shortcuts; on Linux the package ships the seed under
`/usr/share/fluyt/fluyt-shop` and `/usr/bin/fluyt-shop` copies it into `~/.fluyt/apps/fluyt-shop` on first
launch, while a system `.desktop` entry provides the application launcher. An existing Shop is kept in both
cases. After that the shop updates itself from the tap like any other app; there is no separate Shop bootstrap
installer and no per-app installer for other apps.

## Installers and distribution

- Runtime package: on Windows a per-user NSIS installer (`fluyt-runtime-Setup-<version>-x64.exe`) installs to
  `~/.fluyt/runtime` (no admin, Control Panel uninstall entry only) and carries the built Fluyt Shop directory
  next to the runtime. Its `customInstall` hook moves that payload into `~/.fluyt/apps/fluyt-shop` when no Shop
  is installed yet, keeps an existing Shop, removes the payload from the runtime directory, and creates Shop's
  Desktop + Start Menu shortcuts (target `Fluyt Runtime.exe "<shopDir>"`, `icon.ico` when present);
  `customUnInstall` removes those shortcuts while leaving `apps/` and `data/` untouched. On Linux a system
  `.deb` (`fluyt-runtime_<debian-version>_amd64.deb`) is assembled by `code/make-deb.mjs` from electron-builder's
  unpacked runtime and the built Shop payload with `dpkg-deb`: the runtime lands in `/opt/fluyt`,
  `/usr/bin/fluyt-runtime` links to it, `/usr/bin/fluyt-shop` is the per-user first-launch seed wrapper,
  `/usr/share/fluyt/fluyt-shop` holds the seed, and `/usr/share/applications/fluyt-fluyt-shop.desktop` plus the
  hicolor icon provide the system launcher. Installing it needs admin rights once; per-user apps/data stay in
  `~/.fluyt` and the runtime package itself carries no per-user runtime under `~/.fluyt/runtime`. `resources/`
  stays pure runtime (`app.asar` only). Runtime upgrades on Linux reinstall the `.deb` through Shop and
  `pkexec`/`dpkg`.
- Other apps have no standalone installer: they are installed, upgraded and uninstalled by Fluyt Shop from the
  tap zips (zip laid down in `~/.fluyt/apps/<id>/` with shortcuts/`.desktop` launchers). Uninstall leaves
  `data/<id>` alone.
- No code signing yet, so on Windows the first run is stopped once by SmartScreen.
- Tap releases (`.github/workflows/release.yml`, manual `workflow_dispatch`): a Windows + Linux build matrix calls
  the repo scripts and binaries directly (`just` is only a local-dev entry point and is not installed on runners).
  Each build job builds the `fluyt-shop` payload and then its runtime artifact; the publish job publishes
  `@fluyt/contract` and `@fluyt/cli` to npm when their version is not on the registry yet (`publish-missing.mjs`),
  builds all apps (`@fluyt/cli build` / `make-release.mjs`), creates GitHub Releases tagged `runtime-v<version>`
  and `app-<id>-v<version>` (assets: Windows `.exe` + Linux `.deb` runtime packages and each app's
  `<id>-<version>.zip` + `.sha256`; existing tags are skipped and never overwritten), then merges
  `release/tap-payload/` into the tap repository with `make-release.mjs merge-tap` and pushes it with the
  `TAP_PUSH_TOKEN` PAT. Secrets: `NPM_TOKEN`, `TAP_PUSH_TOKEN`. GitHub Immutable Releases should be enabled on
  the repository so published release assets cannot be replaced.

## Screenshot mode

`Fluyt Runtime.exe` (Windows) / `fluyt-runtime` (Linux) `--shot <png> <app-dir>` is a verification hook, not a user-facing feature: after the first
window's `did-finish-load` (or `did-fail-load`) it waits 1.5s for a painted frame, captures the page to PNG, and
quits. `just shot <id>` builds the runtime and all apps into `dist-apps/`, runs this against `<id>`'s staged
directory (optional isolated `FLUYT_HOME`) and leaves the PNG in `shots/` (not committed).

## Tests

Vitest suites cover the contract shape rules, the builder's staging copies/manifest projection/refusals, the
Debian runtime package assembly and bootstrap wrapper (`code/make-deb.mjs`: system layout, first-launch Shop
seed, existing Shop kept), and the runtime's manifest reading / taskbar-icon sync / path-escape refusal. The
end-to-end proof is the sample app: build it, launch it via the runtime, confirm the window renders and
`app.getPath('userData')` resolves to `data/<id>` (`just shot`).
