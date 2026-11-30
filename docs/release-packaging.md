# Packaging & distribution (Windows installers)

There are **two distribution artifacts**, neither containing the other:

1. **The runtime installer** — one `airship-runtime-Setup-<version>-x64.exe`, installed once and
   shared by all, nailed into `~\.airship\runtime` (per user, no admin rights). It is **pure
   runtime**: not one app bundled.
2. **App installers** — one `<id>-Setup-<version>.exe` per app, a per-user install (no admin
   rights), placing the `<id>.airship` into `~\.airship\apps\<id>\` in the same tree and leaving a
   shortcut behind as the launch program.

**The client machine needs neither Node nor Electron.** The runtime installer carries Electron
itself; an app installer only wraps one archive, and running depends on the installed runtime.

```bash
just build                # one command, all three: runtime installer → app packages → app installers
just app-installer airship-life-game   # rebuild just that one app's installer
just installers           # rebuild all app installers (produces all packages first)
```

Artifacts:

| Path | What it is |
|---|---|
| `release/airship-runtime-Setup-<version>-x64.exe` | the runtime installer (pure runtime); **to distribute the runtime, ship only this file** |
| `release/airship-runtime-Setup-<version>-x64.exe.sha256` | SHA256 of the same content, so a download/transfer cannot be silently altered |
| `release/win-unpacked/` | the no-install loose directory (`airship.exe` with one package path on the command line runs by double-click too — for your own debugging) |
| `release/apps/<id>-Setup-<version>.exe` | each app's per-user installer (+ same-named `.sha256`); **to distribute an app, ship this** |
| `dist-apps/<id>.airship` | each app's package (a zip archive under another extension), the app installers' input |
| `release/*.blockmap` / `latest.yml` | side files for delta updates — unused today, harmless to leave |

## Command quick reference

| Command | What it does |
|---|---|
| `just build` | runs all three: `build-runtime` for the runtime installer → `build-apps` for the packages → `installers` wraps each installer |
| `just build-apps` | only builds per app and packs into `dist-apps/<id>.airship` archives |
| `just build-runtime` | only builds the runtime installer: clean → compile → NSIS → self-check (the `.sha256` is written by the self-check) |
| `just app-installer <id>` | builds that one app's installer: first its package, then wraps it into a per-user `setup.exe` |
| `just installers` | builds all app installers: `build-apps` first, then one per app on the roster (the roster shares its source with packaging: `code/app-dirs.mjs`) |
| `just compile` | only compiles the runtime's two targets → `src/runtime/out/{main,preload}` (no renderer) |
| `just verify-installer` | post-build self-check (six things, below) |
| `just shot` | per-window screenshots, verifying "it really runs" (run at least once before shipping an installer) |

> **Order matters**: the `makensis` used by the app installers is the one in electron-builder's
> cache (no new dependency), so **run `just build-runtime` once first** (electron-builder downloads
> NSIS into the cache), then build the app installers. With no makensis in the cache, the generator
> fails loudly and points back at this note. In `just build`, `installers` is already sequenced
> after `build-runtime`, so the one command satisfies the ordering itself.

> Why cleaning is a required step: the runtime installer's name is decided solely by the version in
> `src/runtime/package.json` — without a bump it is forever the same file name, and one run that
> fails to write the installer (a half-failed `dist`, or only the unpack step ran) leaves the previous
> one sitting in place masquerading as the freshly built version. `verify-installer` matches by name
> and checks only the PE header and the NSIS signature — an old package passes all green, and it
> even rewrites the `.sha256` to match the old package. The rule: **installers in release/ must
> always equal the last build; better none than a stale one**. Cleaning has two tiers:
> `clean-release` removes the whole directory with `rm -rf release`, run at the start of
> `just build-runtime` (the runtime family and `release/apps/` go to zero together, so after a
> standalone runtime build you must rerun `just installers` to have app installers);
> `clean-app-installers` runs the `code/clean-installer.mjs apps` tier, deleting the
> `release/apps/*-Setup-*` family (exe / .sha256), run by `just installers` — the app roster does
> change, and an old installer left behind by a deleted app likewise masquerades as the last build.
> `win-unpacked` is deleted along with the whole directory; electron-builder rewrites it wholesale
> each time. When deletion fails (a live instance or the indexer holds it), `rm -rf` exits non-zero
> and packaging breaks at the very first step. Running `just app-installer <id>` alone does not pass
> through the `apps` tier: it only deletes its own single same-named old package (the generator's
> entry, same rule).

## What goes in

1. `just build-apps` → `code/build-apps.mjs` builds per app and packs into `dist-apps/<id>.airship`.
   **These archives never enter the runtime installer** — the runtime is pure. The package manifest's
   `sdkVersion` is read from the **root** `package.json`'s version.
2. `just compile` → `electron-vite build` emits the **two** targets `out/main` + `out/preload`.
   The runtime has no documents of its own: no renderer target in the config, and `out/renderer`
   must not exist in the artifacts (the old-era renderer left there would sit on masquerading as an
   artifact — hence `rm -rf src/runtime/out` before compiling).
3. `electron-builder --win nsis` (config in `src/runtime/electron-builder.yml` + `build/installer.nsh`):
   - `app.asar` ← `out/**`, `package.json`, `assets/icon.png`, `assets/tray.png`;
   - `resources/` holds only `app.asar` and NSIS's `elevate.exe`: **no airship package at all**
     (pure runtime). The root package.json has no dependencies anymore (foliate-js is listed under
     airship-reader as a devDependency, built into the package; pdfjs-dist retired along with the PDF
     app on 2026-11-26), so the old "exclude some node_modules directory" entries are no longer needed.
   - `perMachine: false` (per user, no admin rights), landing nailed to `~\.airship\runtime` — the
     single source of truth for the directory is `customInit` in `installer.nsh`
     (`StrCpy $INSTDIR "$PROFILE\.airship\runtime"` **plus** writing the same path into the
     `InstallLocation` of `${INSTALL_REGISTRY_KEY}` (= `HKCU\Software\<guid derived from appId>`)),
     and `allowToChangeInstallationDirectory: false` removes the change-directory page.
     Why both sentences are needed: the assisted wizard's install-mode page runs `setInstallModePerUser`
     in its pre-function (`multiUser.nsh`), which **reassigns `$INSTDIR`** — it first reads that
     registry value, and if absent falls back to the default
     `$LOCALAPPDATA\Programs\airship`. Writing only the `StrCpy` meant the welcome page read
     `~\.airship\runtime` while every file landed in `AppData\Local\Programs\airship` (installed once
     on a real machine on 2026-11-26; caught because the registry uninstall entry read out the actual
     landing place; PK-035 pins that both sentences must be present together). That key was always the
     template's own install-path record (`include/installer.nsh` writes `InstallLocation $INSTDIR`
     after install) — here it is merely pre-written as a fixed value, and neither upgrades nor
     history count.
   - **The wizard has no "install for all users" tier**: under `perMachine: false` the assisted
     wizard always inserts one "for all users / only for current user" page
     (`PAGE_INSTALL_MODE` in `assistedInstaller.nsh`), while `allowElevation: false` merely disables
     that control on non-admin and adds an English "must run as admin" line — the page stays.
     The real gate is `customInstallMode` in `installer.nsh` pinning `$isForceCurrentInstall` to 1
     (the page's pre-function runs `setInstallModePerUser` + `Abort` directly). Leaving it unpinned
     produces the split "files land in `$PROFILE`, uninstall entry writes HKLM", and it would first
     uninstall the HKCU copy (`installSection.nsh`). The template spells the hook two ways
     (gate `!ifmacrodef customInstallmode`, insertion `!insertmacro customInstallMode`), but **NSIS
     macro names are case-insensitive** — they are the same macro; defining it twice makes makensis
     report `macro named "customInstallMode" already exists`, so it may be defined only once (tested;
     PK-035 pins this).
   - The main exe is `airship.exe` (`productName: airship`); the app shortcuts target it.
   - The runtime has no UI of its own: no Desktop/Start-menu shortcuts, only the Control Panel
     uninstall entry (`airship runtime`). Uninstalling **never touches** user data
     (`deleteAppDataOnUninstall: false`; the shelf and settings live in the data and shared areas
     under `~\.airship`).
   - The welcome page (`customWelcomePage` in `installer.nsh`) reads the fixed install directory out
     for people to see — the install process can check where it goes, but the directory stays nailed
     and unchangeable (`allowToChangeInstallationDirectory: false`). Its title and body ride as a
     SimpChinese + English `LangString` pair (PK-042): the language dialog from `installerLanguages`
     picks what is read, and a silent run speaks the default (zh_CN is listed first).
   - The finish page carries no "run" checkbox, and clicking "Finish" closes the window directly
     (`runAfterFinish: false` → `HIDE_RUN_AFTER_FINISH`): the runtime has no UI, so finishing an
     install should not prompt "run airship?".
   - The wizard language auto-selects Simplified Chinese or English based on the system UI language.
4. `just app-installer <id>` → `code/make-app-installer.mjs` wraps `dist-apps/<id>.airship` into a
   per-user `setup.exe` (contract PK-031~035). NSIS `RequestExecutionLevel user`:
   - The UI is a MUI2 wizard (welcome / progress / finish + three uninstall pages, Simplified
     Chinese + English; the icon is the `.ico` stored at the package root): the welcome page reads out
     the install directory, packages with a backend add one feature sentence, the progress page
     scrolls no logs, and clicking "Finish" closes the window directly.
   - `.onInit` finds the runtime (`AIRSHIP_PATH` > `~\.airship\runtime`); if not found it prints
     "airship runtime not found", aborts, and writes not a single file. The wording is baked into the
     script from `@airship/contract`; the script never writes its own plain-language copy.
   - Lands at `$PROFILE\.airship\apps\<id>`, placing the archive and the `icon.ico` inside the package.
   - One shortcut each on the Desktop and in the Start menu: target `"<runtime>\airship.exe"`,
     argument `"<install dir>\<id>.airship"`, both quoted, icon = the app's own `.ico` (not the
     runtime's).
   - HKCU uninstall entry. Uninstall deletes the install directory, both shortcuts, and the registry,
     and **never touches** the settings and data at `~\.airship\data\<id>` in the same tree.
   - This `.mjs` imports `@airship/contract` directly (Node 24's type stripping handles the contract
     package), so the wording and the id shape exist exactly once.

## Version numbers

- The **runtime installer**'s file name, exe file version, and uninstall-entry display all come from
  the `version` in `src/runtime/package.json` (the packaging project root is `src/runtime`,
  `electron-builder --projectDir src/runtime`).
- The **package manifest's `sdkVersion`** is read from the **root** `package.json`'s `version`
  (`code/build-apps.mjs`). The root and `src/runtime/package.json` numbers **stay in lockstep** —
  they are the same release artifact, and disagreeing equals the manifest telling lies.
- **App installer** file names take the `version` from `src/apps/<id>/package.json`: app versions
  **evolve independently**, never jumping with the runtime.
- The runtime's `package.json` pins electron to a **fixed version** (`45.2.3`, no `^`) —
  electron-builder fetches binaries by it, and a range gets rejected.

## Post-build self-check (six things)

`code/verify-installer.mjs` (with which `build-runtime` finishes):

1. `release/` contains an installer whose name matches the version in `src/runtime/package.json`;
2. it resembles a Windows installer (PE's MZ header + NSIS's NullsoftInst signature);
3. the `.sha256` beside it has been written;
4. the no-install `win-unpacked` contains the main exe (`airship.exe`);
5. **the installer is pure runtime** — `resources/` holds only `app.asar` and `elevate.exe`, no
   airship package of any kind;
6. **the runtime artifacts carry no render target and no launcher channel** — `out/renderer` must not
   exist, and `launcher:` or `airshipShell` must not appear in `out/main` or `out/preload` (after the
   launcher family retired, either showing up in artifacts means someone merged the old face back).

## How far it has been verified

- **Eight windows really ran** (this round's `just shot`, compiled artifacts run directly): argv
  pointed at all eight packages at once; the screenshot fixture opened each window, pressed the
  shutter, closed it and moved on — all eight captured (`shots/<id>.png`), each window loading
  `airship://<id>/index.html`. Per-window working sets and first-paint times are in
  `docs/architecture.md` §3.1.
- **Runtime installer built + self-check passed**: `just build-runtime` produced
  `airship-runtime-Setup-0.4.0-x64.exe`, all six checks green (MZ header, NSIS signature, SHA256,
  win-unpacked main exe, pure runtime, no renderer/launcher channel in artifacts).
- **This round's four install-UX changes** (2026-11-19): the runtime welcome page reads out the fixed
  install directory (`customWelcomePage` in `installer.nsh`); clicking "Finish" closes the final page
  directly (`runAfterFinish: false`); app installers moved to the MUI2 wizard; the first-direct-run
  confirmation card was deleted (no confirmation popups at runtime anymore). Verified by:
  `just check` all green (558 passed / 10 skipped, casecov zero diff), the rebuilt runtime installer
  passing all six checks, and all eight app installers really compiling with MUI2. **The real-machine
  install walkthrough** (the welcome page really reading the path, finishing really popping nothing,
  double-clicking the app really not popping the card) only counts after an actual install —
  installing the runtime and touching old data under `~\.airship` are system-level actions, executed
  by the user.
- **App installer really installed and uninstalled** (third-tier sample, airship-life-game): the
  shortcut launches it via double-click (log line `[airship-life-game] app window opened`); uninstall
  cleaned the install directory, both shortcuts, and the HKCU registry, and the data under
  `~\.airship\data\airship-life-game` had identical SHA256 before and after.
- There is only one tree for landing places: the daily one at `~\.airship` (runtime under `runtime\`,
  packages under `apps\<id>\`, data under `data\<id>\`). In-repo `just dev` no longer shares data
  with it — the recipe points the whole home at the project's `.airship-dev/<id>` via
  `AIRSHIP_HOME`; shot mode moves everything to `~\.airship-shot`. Electron's own browser profile is a
  separate district `~\.airship\profile` (nailed there by the main process at startup),
  `app.setName('airship')` exists so logs and shell identity read correctly, and **the data layout
  does not follow userData** (paths.ts derives from `airshipHome()`).

## What we haven't done (honestly)

Collected in [todo.md](todo.md): TD-003 no code signing, TD-004 no auto-update pipeline, TD-005
wants the Inno Setup tier of polish (Inno 6 must be installed first), TD-013 SDK standalone release
and version negotiation, TD-014 package provenance trust and update chain.

For whoever receives an installer there is only one thing to announce in advance: **there is no
signature, so the first run gets blocked once by SmartScreen as an "unknown publisher"** — click
"Run anyway" and you are through. Neither installer asks for admin rights (both are per-user, both
land inside the one `~\.airship` tree).

## Client machine requirements

- Windows 10 or later (Electron 45's floor); Windows 11 actually recommended;
- install the runtime first, then the apps (an app installer aborts when it cannot find the runtime);
- only airship-wsld has an extra requirement: `C:\Program Files\WSL\wslc.exe` on the machine (ships
  with WSL 3), or an explicit `AIRSHIP_WSLC_PATH`. Without it, everything still installs and runs:
  airship-wsld displays "wslc is not available on this machine: …" and the other apps are unaffected.
