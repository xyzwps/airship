# airship architecture

This document explains **why it is built this way**, and which pits were hit while building it.
User-visible contracts (which sentence the UI displays, what shape the file on disk has) live in
the spec books, indexed at [specs/index.md](specs/index.md); everything not yet done / not doable /
not this round lives in the one and only copy, [todo.md](todo.md). This file does not copy their
content — it covers structure and rationale only.

## 1. System composition

airship is a **runtime + bolted-on apps** structure, like a JVM / .NET: the runtime is installed
once and shared by all, and each app is an independently installed small package with its own
launch shortcut.

```
airship runtime (one Electron process, src/runtime/, @airship/runtime)
  ├─ main process: registers the packages passed on the command line, opens windows,
  │    implements the system face, the package protocol, single-instance forwarding
  ├─ preload: exposes only the one face of window.airship
  └─ no UI of its own: draws no launcher, never scans disk looking for apps

Apps (eight, src/apps/<id>/, one airship package each)
  airship-reader Reader · airship-dago Dago · airship-life-game Life Game
  airship-ffmpeg FFmpeg · airship-wsld WSLD · airship-svg-editor SVG Editor · airship-s3 S3 · airship-icon Icon Helper
  each app = the <id>.airship archive + its own per-user installer + one shortcut
```

The runtime installs once, nailed to `~\.airship\runtime` (per user, no admin rights).
An app is installed by **its own installer** into `~\.airship\apps\<id>\` in the same tree
(also no admin rights); the installer leaves a shortcut on the Desktop and in the Start menu whose
target is the runtime's `airship.exe` plus the absolute path of that package.
Double-click the shortcut → the runtime registers that package → the app's window opens.

**The runtime knows no specific app.** Which packages to run is decided by the command line
(`airship.exe <id>.airship`, several can be passed at once): register one, open one window; with no
package path given it prints a usage line and exits — there is no "open an empty launcher and wait
for someone to pick" path. The installer artifacts contain not a single line of app code, and the
runtime itself has no render target. Adding / updating / removing an app never touches the runtime.

One app, one window, one renderer process. An app can touch the system only through
`window.airship`, and what it may touch is guarded by the identity gate; touching disks and the
network is not on this face — it belongs to the backend the app ships inside its package.
Multiple apps share **one runtime process**: a second launch forwards the package path to the
instance already running (see §3).

The code splits into five areas, and the direction must never flip (see §4):

| Area | Package | What it owns |
|---|---|---|
| `src/runtime` | `@airship/runtime` | main process, preload, windows, system-face implementations, package protocol, single-instance forwarding |
| `src/sdk` | `@airship/sdk` | the host (title bar / theme application / insets / placeholder), the shared bilingual machinery (`useDict` / `useLang` + the shared language and theme vocabularies, book `lang.md`; each app draws its own language switcher), the icon key, CSP, test fixtures; the part destined for standalone release |
| `src/apps/<id>` | `@airship/<id>` | the eight apps, each self-owning its `index.html` + `main.tsx` |
| `src/shared/contract` | `@airship/contract` | contracts, manifest types, refusal wording, registration and package-shape rules |
| `src/shared/textdecode` | `@airship/textdecode` | Chinese text decoding |
| `src/shared/components` | `@airship/components` | the base UI parts the apps share (vendored shadcn/ui sources over Radix, Tailwind utilities whose colors point at the SDK's CSS variables); private, and it owns no wording |

## 2. Seven invariants

These are the hard constraints where "not following them means getting it wrong"; most are guarded
by book ids or cases.

- **I-1 One app, one window, one renderer process.** Isolation is what windowing actually buys:
  one app crashing does not take others down, and changing one app says nothing to the other seven.
- **I-2 Apps can touch the system only through `window.airship`.** No `ipcRenderer` in sight, and no
  file handles through the bridge; calls impersonating another app are refused outright with a
  readable reason (wording in `@airship/contract`). Only the identity gate remains as the boundary —
  ownership is looked up by the main process from the sender window, never self-reported by the app.
- **I-3 Identity is bound and injected by the runtime; an app cannot impersonate another.** The
  preload injects the id from the launch arguments, and the main process re-confirms ownership via
  `event.sender`. App code never passes its own id.
- **I-4 Data is centrally hosted by the runtime.** Each app's data lands in its own family under
  `~\.airship\data\<id>\`; apps do not pick their own on-disk locations.
- **I-5 Adding an app changes no file on the runtime side.** The roster comes from the packages
  passed on the command line, not a hardcoded id table. The contract layer deliberately keeps no id
  list (`AppId = string`, validated at runtime). AP-010 guards this: no literal for any specific app
  id may appear in runtime product code.
- **I-6 Apps and the SDK must not import the runtime.** The boundary is held by node's resolver
  (specifiers always written as package names, `@airship/...`), not by comments. AP-013 guards this.
  The DOM the shell gives app windows is the SDK's one and only copy.
- **I-7 External programs are launched by the backend the app ships in its package.** "Whether
  ffmpeg / wslc exists on this machine and where it lives" is app knowledge, not contract knowledge —
  the runtime knows no specific tool name and keeps no tool registry. The runtime only owns the
  backend process's own life and death; child processes under a backend are reaped by that backend.

## 3. Process & window model

**A single runtime process.** All app windows live in the same Electron main process, each with its
own renderer process. There is no launcher window; the runtime draws no UI of its own.

**Startup flow** (`src/runtime/main/index.ts`):

1. `app.setName('airship')` (otherwise Electron's default name takes `@airship/runtime` from
   package.json, which reads badly in logs and shell identity) + `app.setPath('userData',
   profileDir())`, nailing the browser profile alone into `~\.airship\profile`.
   **The data layout does not follow userData** — paths.ts derives everything from `airshipHome()`;
   changing either side means thinking about the other.
2. Take the single-instance lock **before `whenReady`**:
   `const GOT_LOCK = SHOT_MODE || app.requestSingleInstanceLock()`. Failing to get it is not an
   error — the argv is handed by Electron automatically to the first instance's `second-instance`,
   and this run goes straight to `app.quit()`. The first line of `whenReady` is
   `if (!GOT_LOCK) return`: otherwise the second instance would also run the whole startup, open a
   duplicate window, and then exit (caught on a real machine: two airship-dago windows, one each).
3. Inside `whenReady`: install the package-protocol handler, register IPC, and wire backend-pushed
   events to the "deliver to the owning window only" routing.
4. Pick the package paths ending in `.airship` out of argv (`archivesFromArgv`, relative paths
   resolved against cwd). None at all → print the usage line (`usageLine()`) + `app.exit(1)`,
   open no UI.
5. `registerPackage(archive)` one by one: read the manifest from the archive, validate shape and
   reference boundaries, install it into the **active package table**. Anything unqualified exits
   loudly (error dialog + exit 1) — never a silently missing window.
6. `runPackage` one by one: `openAppWindow(id)` (no confirmation gates at runtime; direct runs
   raise no cards). If not a single window opened (all failed) → `app.quit()` — no reason to keep
   the process alive.

**The active package table is process-level and holds only the packages argv pointed at**
(`packageRegistry.byId` Map); it never scans disk. "Which apps are installed on this machine" is not
something the runtime is supposed to know — it only knows "which packages I was asked to run this
time".

**Single-instance forwarding** (`second-instance`): the second launch's argv is forwarded to the
instance already running. Relative paths resolve against **the second instance's cwd** (Electron
hands over the other side's cwd too); shortcuts carry absolute paths, unaffected.
Same id + same archive → `registerPackage` returns the one already in the table and
`openAppWindow` focuses it; same id + different archive → refused (wording in the contract layer);
a new package → just open its window.

**No confirmation gates at runtime**: after installing, double-clicking the shortcut opens the
window directly. The old "first direct run of an unknown package" confirmation card (`runConfirm`,
PK-027~030) retired on 2026-11-19, and `run-confirm.json` was deleted with it.

**Windows** (`openAppWindow` in `src/runtime/main/windows.ts`): frameless (`frame: false`, the title
bar is drawn by the SDK); size comes only from the manifest (if unset, the runtime default
1100×740); position is not remembered — the system places it each time. The ledger
(`windowLedger`) decides "open a new one or focus the old one": an already-open window of the same
id is focused, never duplicated. Apps unsupported on this platform (manifest `platforms` excludes
the current one) never get a window at all, and the reason is printed loudly.

**Events go only to the owning window** (`targetsFor` in `routing.ts`): backend-pushed task progress,
tray clicks and the like are delivered only back to the owning window — no global broadcasts. If the
window is gone, the event is dropped. This was extracted into a pure function precisely so it could
be tested — it is the last link in isolation.

**Taskbar identity is given per window.** After creating a window, `windows.ts` calls
`setAppDetails({ appId, appIconPath, relaunchCommand, relaunchDisplayName })` (win32 only; the last
two must come as a pair or the shell ignores both). The old
`window.setAppUserModelId?.(...)` was fake-green — the method only exists on `app` (process-level),
never on BrowserWindow, and the optional chain swallowed the failure into a silent no-op, leaving
all eight apps sharing the single identity `dev.xyzwp.airship`. Now `appId` is
`dev.xyzwp.airship.<id>`, and the icon is the package's prepared `icon.ico` from the package root
(PK-036), dropped at `~\.airship\icons\<id>.ico` for the shell — the shell only accepts an on-disk
`.ico`; asar and `airship://` are not something it reads. When that file is missing from the
package, the identities are still split, only the runtime's icon serves as fallback and a line is
written to the log. The criteria are SH-010 / SH-034 / SH-035 in `runtime.md`. **The other half, not
yet done**: the `.lnk` carries no per-app AUMID (bare NSIS `CreateShortCut` cannot write
`System.AppUserModel.ID`; that needs the ShellLink plugin) — recorded as TD-001 in todo.md.

**Crash isolation**: one renderer crashing does not take down the main process or other windows.
The main process's uncaught exceptions / unhandled rejections are logged, not fatal.

**Close-out**: `window-all-closed` → reap each window's backend process, clear the trays, quit
(non-macOS). Programs started by a backend itself are reaped by that backend's exit hook.
Shot mode is the exception — it opens a window, shoots, closes it, then moves to the next, with the
lifecycle managed by `runShotMode` itself (`app.quit()` at the end); `window-all-closed` returns
immediately in shot mode, otherwise only the first window gets captured (a regression caught after
the launcher retired).

### 3.1 Measured numbers

Performance is reported as **user-perceivable metrics**, and must come with measured numbers.
`just shot` prints two kinds of lines while screenshotting window by window: `[metrics]` is each
window's working set (sampled while the window is still open — after closing it, the number is
gone), and `[perf]` is first-paint mount time (`mountMs`, from window open to the renderer reporting
ready) plus assorted markers. Shot mode moves the whole home to `~\.airship-shot` (touching neither
the daily data nor the browser profile), opening each window, pressing the shutter, closing it and
moving on — so every number belongs to that one window in isolation, not the accumulated total of
eight open at once.

This round (2026-11-19, `just shot`, compiled runtime artifacts run directly, DPI 1.5):

| Window | Working set | First-paint mount |
|---|---|---|
| Dago | 86 MB | 155 ms |
| Reader | 100 MB | 507 ms |
| WSLD | 99 MB | — (`wslc located` marker: 535 ms) |
| Life Game | 102 MB | — |
| SVG Editor | 112 MB | — |
| S3 | 102 MB | 540 ms |
| FFmpeg | 102 MB | 540 ms |

Working sets exist for all eight windows; first-paint mount only has numbers for the windows that
report a ready marker (Life Game / SVG Editor / WSLD did not report a mount marker this round;
WSLD's line was the "wslc located" marker). EPUB page-turn latency was never sampled separately
(TD-012) — right now there is only the "open to first paint" number. UI looks (whether the real
typesetting is nice) go through the `just shot` screenshot walkthrough, and its artifacts do not
enter the codebase.

## 4. Layering and dependency direction

```
Apps (src/apps/<id>)  ──depends──▶  SDK (src/sdk)  ──depends──▶  Contract (src/shared/contract)
       │                            │                            ▲
       └──────depends───────────────┴────────────────────────────┘
                                    │
        Apps also depend on ─▶ Shared pkg (components) ──styling only──▶ SDK's CSS variables
                  Shared pkg (textdecode) ──depends──▶ Contract
runtime (src/runtime) ──depends──▶ Contract + SDK (the one host DOM)
```

The direction must never flip:

- **Apps and the SDK must not import `src/runtime/**`** (AP-013). The runtime also imports no
  specific app — the roster comes from the packages passed on the command line. This is held by
  node's resolver: specifiers are always written as package names (`@airship/...`), and all
  hand-written aliases have been torn out.
- **The contract layer is the bottommost piece.** Anyone may depend on it; it depends on no upper
  layer. The bridge contract, manifest types, refusal wording, and registration/package-shape
  rules all live here. `protocol.ts` is the interface contract between the runtime and apps
  (`AirshipBridge`) — airship's single most important file: everything an app can do is declared
  here, the preload exposes exactly this table, and the main process implements exactly this table.
- **Shared packages belong to the lower half of the dependency graph**; depending in reverse on
  runtime UI code would break the rules we set for ourselves. Hence `AppApi` (contract + its own id)
  lives in the contract layer, not in the runtime's UI layer.
- **The SDK is the piece destined for standalone release**; changing its exports equals changing the
  public surface (TD-013). The DOM the runtime gives app windows is the SDK's one and only copy —
  there is no `AppHost` in `src/runtime`, and no `app.html`.

Every area is an npm workspace package. The root `package.json` declares `workspaces` only and has
**no scripts**; commands go through the justfile exclusively. In each package, the SDK and react are
listed under `devDependencies` — they are built into the package, so nothing needs to be installed
on the machine at runtime (AP-016 pins this).

## 5. The contract bridge

### 5.1 Contract (`src/shared/contract/protocol.ts`)

`AirshipBridge` declares every face an app may touch: `paths` / `theme` / `setTheme` / `settings` /
`dialog` / `backend` / `tray` / `notify` / `log` / `window` / `on`.
**No app parameter**: identity is injected by that window's preload from the launch arguments, and
the main process re-confirms ownership via `event.sender`. An app never sees the act of "passing an
id", so it cannot impersonate another app. The wire format (preload ↔ main process) still carries
the id — that is an implementation detail and does not enter the contract.

`AppApi = AirshipBridge & { id }`: the id is used for display and logging only and never takes part
in any permission decision. `AppPaths.runtimeVersion` is the runtime version.
`SettingsScope = AppId` — the runtime keeps no settings screen of its own, and window looks such as
the theme also land in the app's own settings file (written through the `theme:set` window-face
channel, not through the app's settings face).

Event channel `ShellEvent`: `tray:click` / `window:maximized` / `backend:event` / `backend:exited`.
Whatever a backend pushes on its own (task chunks and completion, say) rides inside `backend:event`,
and the `method` names inside are agreed between an app and its own backend — the runtime ferries
them without interpreting. **There is no `theme:changed` global broadcast** — themes are remembered
per app (see §10), so no broadcast is needed.

### 5.2 Preload (`src/runtime/preload/`)

Exposes only the one face `window.airship`, implemented per the contract table. There is no
launcher face (the `airshipShell` / `apps()` / `InstalledApp` family retired with the launcher).
The renderer gets neither `ipcRenderer` nor absolute paths — a path can only be obtained through the
preload's `webUtils.getPathForFile(file)` (used when a file is dragged into the window).

### 5.3 Main-process IPC (`src/runtime/main/ipc.ts`)

Implements each method per the contract table and looks up ownership from `event.sender`. Calls
impersonating another app are refused outright. The error wording follows the interface it guards:
`AirshipBridge`'s refusal sentence is in `@airship/contract`'s `bridge.ts`, package and registration
ones in `packageRules.ts` / `registryRules.ts`, direct-run and backend-entry lines in
`runtime/main/messages.ts`, and the installer's runtime-not-found sentence in `@airship/cli`'s
`installer.mjs` (our own plain sentence — Electron-internal wording such as
"Error invoking remote method" never surfaces).

### 5.4 Single source of truth for refusal wording

Each sentence lives in the same file as the interface/rule it describes; consumers only reference,
never rewrite. **The UI must not copy one again** — the installer welcome page's UI phrasing of the
backend feature (`BACKEND_PHRASE`) living in the contract layer is one instance of this rule.

### 5.5 SDK API hook

App side uses `useAppApi()` (`src/sdk/api.ts`) to get `window.airship`. When it is absent the message
is read out loudly — `window.airship is missing (app <id>): this package was not opened by the
airship runtime, or preload failed to load` — rather than a silent no-op. The normal entry is the
runtime opening the window at `airship://<id>/index.html`.

## 6. Boundaries and what gets through

The renderer is not sandboxed, so no bitmap-style declaration would stop someone truly bent on
circumvention, and an authorization surface cannot stand up; settings / log / tray / notify are
basic features used by everyone, and the clipboard simply does not enter the bridge — the window is
a browser anyway, so reads and writes go through the native `navigator.clipboard`, with the runtime
neither proxying nor opening another gate. Files also stay off the bridge: the renderer only renders;
reading bytes, writing artifacts, copying and deleting have nothing to do with rendering and belong
to the backend the app ships in its package (`node:fs` is right there at hand). So the only real
boundaries left are one identity gate plus one package convention:

| Boundary | What it governs | Where it is judged |
|---|---|---|
| Identity | A call is honored only against the ownership injected by preload and re-checked from `event.sender` in the main process | I-3; `assertSender` + `assertApp` in `ipc.ts` |
| Package shape | The backend process starts only if `backend.js` is seen in the package; without it the channel does not exist | PK-040/041, `backend.md` |

**Windows send no requests**: endpoint responses carry no cross-origin grants, and for the runtime to
send on a window's behalf it would have to forge response headers, so networking is moved out of the
window wholesale — the app ships its own backend process (next section), the SDK's streaming upload
and chunked download keep running over the backend process's HTTPS module, the renderer neither sends
requests nor touches disk, and CSP and same-origin policy never need loosening for anyone (criteria
notes at the end of `bridge.md` BR-011 and `app-model.md` AP-017).

**The background program is not in the manifest**: whether it exists is judged by package shape, not
asked for as an outside grant. It works by convention: the source project lays a `backend.ts` or
`backend.js` flat in the app directory, the pack pipeline compiles it into the package-root
`backend.js` (PK-040/041); the runtime starts the process only when it sees that entry in the package
(`backend.md`). What a person should learn is the one glance at install time: for a package bundling
a backend, the installer's welcome page reads one extra sentence, "runs its bundled backend program",
wording read from the package shape (PK-033).

### 6.1 Files (belong to the backend shipped in the package)

The only file-related thing left on the bridge is `files.pathFor`, which turns the File object from a
drag/drop or picker event into a native path — it reads the browser's own already-handed-over object,
never crosses the bridge, and occupies no authorization surface. All other reads and writes happen in
the backend process: paths are assembled by the app itself (the data directory comes from
`AIRSHIP_DATA_DIR`, destinations outside it come from dialogs), bytes cross the message face as
base64, and things meant to be drawn directly by an `<img>` (shelf covers) come back as `data:` URLs.

The pattern is three tiers, and every app that uses disk follows this one shape: criteria written in
`backendStore.ts` (unreadable gives null, write failure throws a human sentence), `backend.ts` only
provides the node version of the on-disk implementation plus the message loop, and the renderer-side
copy (`fileBridge.ts`, reader's `library/index.ts`) is left with pure forwarding. The cases run the
same store over the test double's in-memory volume — what is tested is the real backend's logic, not
a second transcription of it.

### 6.2 External programs (belong to the backend shipped in the package)

**The runtime knows no specific tool**: there is no tool registry, and the manifest has no such
column either. To run a command-line program on this machine (ffmpeg, wslc and the like), the app
ships a `backend.ts` in its package with both discovery and launching written in that one file —
first an explicitly pointed path from the environment (e.g. `AIRSHIP_WSLC_PATH`), then PATH, then
known locations (e.g. `C:\Program Files\WSL\wslc.exe`). These three tiers are the app's own judgment;
adding a fourth never requires touching the runtime.

Two reasons: the renderer may have no Node capability, but the bundled backend is an unrestricted
Node process and bitmap-style declarations would not stop someone truly bent on circumvention; and
"installed on this machine or not, and where" is local knowledge — writing it into a published
contract means maintaining a roster on behalf of every machine in the world. An author building a
docker or kubectl shell should not have to register tools with the runtime first.

One call has a 30-second limit (`backend.md` BE-012), so long tasks take the "submit-then-acknowledge"
route on the app side: `start` immediately returns a jobId, and progress/completion are pushed by the
backend as `job:chunk` / `job:exit` events back to its own window (the renderer subscribes via
`api.on`); to interrupt, send `kill`. What closing the window reaps is the backend process itself
(BE-011); its child processes are reaped by the backend — both ffmpeg's and wsld's `backend.ts` kill
still-running tasks in their exit hooks.

## 7. The app model

### 7.1 Manifest (`app.ts`, pure data)

The files an app must have: `package.json`, `app.ts` (the pure-data manifest), `index.html` (the
entry document, referencing `./main.tsx`, **with no CSP written in it**), `main.tsx` (one line
`createAirshipApp({ meta, component, icon })`), `icon.png` (**this one source image only**, no
backing plate, colors baked into the image; svg / jpg / jpeg / webp retired on 2026-11-26, and
leaving one behind is named and rejected). Plus `icon.ico` (the shell icon in the taskbar, a
multi-size 16~256 file the author prepares; the pack pipeline only moves it, never converts).
Missing any piece blows up at pack time; the standard is in [docs/apps/icons.md](apps/icons.md).

The manifest only states "this app's own facts": `name / description / platforms / flush /
defaultWidth / defaultHeight` (`id` is injected at pack time; writing it in the manifest is what
PK-005 rejects). It does **not** write `iconPath`, `order` or other presentational/relation fields
(both were rejected) — the icon is a file convention (that one image at the package root), and
ordering does not exist (there is no launcher grid to arrange).

### 7.2 Package format (`src/apps/specs/package.md`, the PK book)

Archive file name `<id>.airship` — inside is a zip whose entry names are the package-internal paths.
`manifest.json` is projected from `app.ts` by the packer, carrying `schemaVersion` and `sdkVersion`.
The shape of the id, and references that may not escape the package: **the criteria exist only once,
in `@airship/contract`** (`packageRules.ts`), and the pack side and the runtime registration side
call the same functions. The old "written twice on both sides, cases pinning the outputs equal"
(`code/pack-app.mjs` is `.mjs`, and Node cannot resolve the extension-less relative imports used in
this repo's TS, so `.mjs` could not pull in `.ts`) retired together with contract's compilation to
`dist/` — the pack pipeline's body now lives in `@airship/cli`, and packages inside and outside the
repo come from the same implementation. Source packages loaded directly by Node
(`@airship/sdk`, `@airship/contract`) must still **write extensions** in their internal relative
imports (`./csp.ts`), which tsc rewrites to `./csp.js` at compile time.

### 7.3 Registration and installation

**Runtime registration = the packages passed on the command line.** At startup the runtime picks the
`.airship` paths out of argv, reads each archive's manifest one by one, validates shape and reference
boundaries, and installs into the active package table (a process-level Map). **No disk scanning**, no
"package roots" — the old launcher scanning two package roots (dev root + self-install root) to
build a roster retired with the launcher. "Which apps are installed on this machine" is managed by
the app installers and the OS; the runtime only knows "which packages I was asked to run this time".

**App installer** (`code/make-app-installer.mjs`, PK-031~035): one per-user `setup.exe` per app
(`release/apps/<id>-Setup-<version>.exe`), NSIS `RequestExecutionLevel user` (no admin rights):

- Lands at `$PROFILE\.airship\apps\<id>`, placing the `<id>.airship` there (runtime and app live in
  the same `~\.airship` tree).
- `.onInit` first finds the runtime: the `AIRSHIP_PATH` environment variable wins, otherwise
  `$PROFILE\.airship\runtime`; if not found it prints "airship runtime not found" (`runtimeNotFound`,
  the installer's own wording in `src/cli/lib/installer.mjs`) and aborts — nothing is installed.
- The welcome page reads out the landing place; archives bundling `backend.js` add one sentence,
  "runs its bundled backend program" (`BACKEND_PHRASE`, single source of truth at the contract layer).
- Both installers bake their self-written prose as SimpChinese + English `LangString` pairs; the NSIS
  language dialog picks what is read, and a silent run speaks the default (SimpChinese is declared
  first) — package.md PK-042.
- `CreateShortcut` once each on the Desktop and in the Start menu: target = the runtime's
  `airship.exe` + quoted package path + the app's `icon.ico`.
- HKCU uninstall entry. `Section Uninstall` deletes the install directory, both shortcuts, and the
  registry, and **never touches** the data at `~\.airship\data\<id>` in the same tree.
- The UI is a MUI2 wizard (welcome / progress / finish + three uninstall pages, Simplified Chinese +
  English): the welcome page reads out the install directory, the progress page scrolls no logs, and
  clicking "Finish" on the final page closes the window directly; the icon is the `.ico` already
  stored at the package root (taken, not converted).

**The drag-to-install path is gone.** The old "drag the archive onto the launcher and it installs into
the self-install root" family (the drag half of PK-015~020, the uninstall markers on the launcher
toolbar's management key) retired with the launcher. Installing a package has exactly one path: run
the app's own installer. The runtime side has no more scan-packages, drag-install, or
launcher-uninstall code.

### 7.4 Lifecycle

Install (app installer, welcome page reads out the landing place) → double-click the shortcut →
runtime registers + opens the window → use → close the window (reap backend, clear trays) → when the
last window closes, the runtime exits. Uninstall (the app installer's uninstall section) deletes only
the install directory / shortcuts / uninstall entry; data stays. Updating an app = rerun its
installer (same id overwrites the archive); the runtime is untouched.

### 7.5 The eight apps

| id | Name | backend | Platforms | flush | Default size |
|---|---|---|---|---|---|
| `airship-reader` | Reader | yes | all | yes | 600×800 |
| `airship-dago` | Dago | yes | all | yes | 600×800 |
| `airship-life-game` | Life Game | — | all | yes | 1000×720 |
| `airship-ffmpeg` | FFmpeg | yes | all | yes | default |
| `airship-wsld` | WSLD | yes | windows | yes | default |
| `airship-svg-editor` | SVG Editor | yes | all | yes | 1440×900 |
| `airship-s3` | S3 | yes | all | yes | 1180×760 |
| `airship-icon` | Icon Helper | yes | all | no | 720×780 |

Seven of the eight apps each ship a `backend.ts`: dago and s3 do the disk and network work, ffmpeg
and wsld discover and launch command-line programs on this machine (§6.2), and the reader /
svg-editor / icon copies each do their own patch of reading and writing — the library's index and
bodies, exports and font copies, the SVG and the two icon artifacts. The window manifests never ask
for an fs or egress port for their sake (§6 and `backend.md`). `airship-life-game` has no backend: it
has no disk-touching or networking to do. Reader's library lives under `library/` in its own data
directory, and the whole index belongs to that single entry. "default" size = the runtime's 1100×740.
`flush` is the SDK host giving up the insets (the app fills the whole window itself).

## 8. Package protocol and document loading

The custom scheme `airship://<id>/<entry>`: an app's document face reads only its own one package.
Scheme properties are registered before `app ready`, and the handler is installed inside
`whenReady` (Electron requires this). The window loads `airship://<id>/index.html`, and EPUB chapter
stylesheets are `blob:airship://airship-reader/…`.

**One CSP pit**: under `airship://`, a `blob:` URL is no longer covered by `'self'` — foliate's
injected chapter stylesheet is `blob:airship://airship-reader/…`, and if `style-src` does not list
`blob:` it gets blocked (caught once in the 2026-11-07 screenshot walkthrough). CSP is injected by
the SDK at pack time (one for packing, one for development; the per-manifest tiering is gone — that
was the `net` retirement, see §6), and the app's `index.html` writes no CSP.

Archive reading uses fflate (a dependency of `@airship/runtime`): `unzipSync(data, { filter })`
decompresses only the one needed entry, and when listing entry names the filter returns false
throughout — no content is decompressed. Do not switch to unzipping the whole archive — expanding
eight packages is memory handed over for nothing.

## 9. Data and storage

Everything lives inside the one tree `~\.airship` (layout source of truth:
`src/runtime/main/services/paths.ts`; the whole tree can relocate: `AIRSHIP_HOME` makes it wherever
you point — dev uses it to isolate window data into the project's `.airship-dev/<id>`, and shot mode
moves everything to `~\.airship-shot`):

```
~\.airship/
  runtime/                     the runtime's own install (main exe is airship.exe)
  apps/<id>/<id>.airship       the package the app installer placed
  data/<id>/settings.json      the app's private settings (incl. its own theme record)
  data/<id>/                   the app's private data (flat: files go directly at this level)
  data/<id>/cache/             deletable and rebuildable wholesale at any time (hence cache is a reserved name)
  data/<id>/backend/           the shadow backend.cjs of the bundled backend
  icons/<id>.ico               the taskbar icon handed to the shell
  logs/                        logs by date
  profile/                     Electron's own browser profile (userData nailed here at startup)
```

**There is no runtime-level settings.json anymore**: the old shell-level copy retired with the
launcher — themes are remembered per app (landing in `data/<id>/settings.json`), and explicitly
pointing at some program's path goes through the environment (the reader is the app's own backend).

The directory layout depends only on the airship home and the id; **it does not need to know "which
apps exist right now"**. This one was learned the hard way: the old `build()` iterated whatever the
registry held into a cached `apps` table, and it failed to read the moment a window opened.

Writes are atomic (write a staging name, then rename), and a corrupt file is moved aside as `.bad`
without being fatal (the ST book). The app installer's uninstall never touches this data, and neither
does the runtime's uninstall (`deleteAppDataOnUninstall: false`).

## 10. UI and theme

The runtime has no UI of its own. The app windows' DOM is the SDK's one host copy: title bar, theme
application, window insets, placeholder. App authors write only their own body — the title bar being the
one host piece they may take over whole (SH-037 below); the middle of the
title bar reads out "what is being looked at" (a book title is app content, not a window name).

**Title-bar slot band (SH-036, public-surface addition).** Page navigation is interaction, not a
caption, and some apps want it in the chrome next to the app name (wsld's tab band). The SDK exports
`TitlebarSlot`: an app renders it inside its own tree and the children are portaled into the band
between the app name and the setTitle middle — state stays where it was declared, so the seam is a
placement mechanism, not a second copy of the controls. The target element travels through a React
context owned by the host tree — one host is one title bar, and suites mount several hosts into one
jsdom document, so a document-level singleton would let the last-mounted window steal the earlier
window's band. With no host attached the slot falls back to inline rendering rather than
dropping the controls. An empty band keeps the strip's drag region, so the six apps that neither fill
the slot nor take the strip over are untouched pixel for pixel, and the `setTitle` middle keeps its own
lane (SH-019 stands).

**Whole-bar takeover (SH-037, public-surface addition).** Some apps want a chrome that is theirs down to
the colour: dago's warm paper does not meet the host's `--bg-sidebar` anywhere, and repainting a strip
someone else laid out would only produce a seam. So `createAirshipApp` takes `customTitlebar: true` and
the host draws **no title bar at all** — no brand, no slot band, no middle lane; the app's tree starts at
the top of the window and the strip, its height, its fill and its `-webkit-app-region: drag` are the app's
own. There is deliberately no middle shape where the host keeps the structure and the app overrides its
colours: that would put the host's class names into the app's contract, and two sources for one strip.
The two pieces an app should not rewrite are handed over instead: `WindowControls` (minimize /
maximize-restore / close with the host's accessible names and the `window:maximized` subscription, as a
fragment so the wrapper stays the app's) and the theme machinery (`useTheme` — such a window changes the
mode through its own picker, as dago does from its settings view). The app glyph is the app's too: the
package still carries `icon.png` at its root, and a self-drawn bar reads `./icon.png` itself, which is why
`icon` means nothing to the host under this option. The seam is a code-level one, not a manifest field: a
title-bar tier would be a presentation key in `manifest.json`, and `iconPath` / `order` were refused for
exactly that reason — it would also widen `ALLOWED_KEYS`, the PK-005 unknown-key refusal and both sides of
the packaging pipeline for a fact only the renderer cares about. dago is the worked example, and the only
app using it.

**Theme per app (decision A).** The three tiers (light / dark / follow system) are changed by the
theme key in the SDK's title bar, with wording carried over from the old launcher's key. That key keeps
the English tier as a whole sentence (`Theme: …, click to switch to …`, next to Minimize / Restore / Close,
all host wording); an app's own theme picker reads the same table under the language the interface speaks
(LA-009). Each app
remembers its own, landing in its own `settings.json`, written through the `theme:set` window-face
channel, not through the app's settings face. The light/dark decision for "follow system" is computed
in the SDK via `matchMedia` (the main process has no matchMedia and should not guess), and
`setTheme(mode, resolvedHint)` passes the computed light/dark in. **There is no `theme:changed`
global broadcast** — the old "change the global theme once in the launcher, every window follows"
family retired; changing one app's theme now affects no other.

There is no app list / launcher grid (the `airshipShell.apps()` face has retired). Which app opens is
decided by the shortcut.

## 11. Observability

Logs split by day into files, by app into namespaces (LG book), with a fixed line shape; a failed
write is not fatal. The first log of a startup reads out: version, whether in shot mode, platform,
userData, and the packages running. The launcher's settings-screen diagnostic entry is gone (retired
with the launcher). Main-process uncaught exceptions / unhandled rejections are logged.

## 12. Build and packaging

Commands go through the justfile only (`package.json` has no scripts). `just` with no argument lists
all recipes.

| Recipe | What it does |
|---|---|
| `just build-apps` | produce each app's airship package into `dist-apps/` (one independent build per app) |
| `just compile` | compile the runtime's **two** targets → `src/runtime/out/{main,preload}` (`rm -rf out` first) |
| `just dev <id>` | run that one app directly: docs via the vite dev server (hot reload), manifest and icon via the package |
| `just start <id>` | run the built artifacts (docs loaded from the package — the path closest to an installed runtime) |
| `just shot` | per-window screenshots (compile + build-apps first), printing per-window memory and first-paint time |
| `just app-installer <id>` | produce that one app's per-user installer → `release/apps/<id>-Setup-<version>.exe` |
| `just build-runtime` | clean → compile → NSIS → self-check + write `.sha256` (the runtime installer) |
| `just build` | both lines together: produce app packages + build the runtime installer (artifacts never contain each other) |
| `just check` | pre-commit round: types + unit tests + book/case diff |
| `just new-app <id> <name>` | create a new app from `templates/app` |

**Compile has exactly two targets** (main + preload), no renderer — the runtime draws no UI of its
own. `rm -rf src/runtime/out` first, then compile: vite only cleans the targets it will write, and
the `out/renderer` left from the old era would otherwise sit there masquerading as an artifact
(verify-installer pins the reverse: `out/renderer` must not exist).

**The runtime installer** (`src/runtime/electron-builder.yml` + `build/installer.nsh`):
`perMachine: false` (per user, no admin rights), landing nailed to `~\.airship\runtime` — the single
source of truth for the directory is `customInit` in `installer.nsh`
(`StrCpy $INSTDIR "$PROFILE\.airship\runtime"`, inserted after initMultiUser so the override takes
effect, and an old InstallLocation read during upgrade is overridden the same way — "it always
installs under this directory" does not yield to history); `allowToChangeInstallationDirectory:
false` removes the change-directory page. Artifact name `airship-runtime-Setup-<version>-x64.exe`,
main exe called `airship.exe` (`productName: airship`; the app shortcuts target it). The runtime has
no UI of its own: `createDesktopShortcut` / `createStartMenuShortcut` are both false, leaving only the
Control Panel uninstall entry (`airship runtime`). **Pure runtime**: `files` carries only `out/**`,
`package.json`, `assets/icon.png`, `assets/tray.png` — no airship package at all. The root
package.json has no dependencies anymore (foliate-js is listed under airship-reader as a
devDependency, built into the package; pdfjs-dist retired along with the PDF app on 2026-11-26), so
the old "exclude some node_modules directory" entries are no longer needed.

**Version numbering** (the formal agreement is in [version.md](version.md)): the root `package.json`
and `src/runtime/package.json` **stay in lockstep** — same release artifact, they must read the same
number (currently 0.4.4). The installer file name and the exe file version come from
`src/runtime/package.json`'s version (the packaging project root is `src/runtime`); the package
manifest's `sdkVersion` comes from `src/sdk/package.json`'s version (`code/build-apps.mjs`) — that
one is the npm release line (the base-package quartet
`@airship/contract`/`@airship/sdk`/`@airship/cli`/`create-airship-app` evolving in lockstep), a
separate ledger from the installer line's runtime version, and mixing the two sources equals the
manifest telling lies. Each app's own `package.json` version **evolves independently**, never jumping
with the runtime. The runtime's `package.json` pins electron to a **fixed version** (`45.2.3`, no
`^`) — electron-builder fetches binaries by it, and a range gets rejected.

**Cleaning** has two tiers, pinned in the justfile: `clean-release` removes the whole `release`
directory with `rm -rf`, run at the start of `build-runtime` — the runtime installer and the
`release/apps/` family go to zero together, so after building only the runtime installer, app
installers are empty until `just installers` reruns; `clean-app-installers` runs the
`code/clean-installer.mjs apps` tier, deleting the `release/apps/*-Setup-*` family (exe / .sha256),
run by `installers` before building all installers. The installer name is decided by version alone:
without a bump it is forever the same file name, and one run that fails to write the installer leaves
the previous one sitting in place masquerading as the just-built version — and the app roster does
change: an old installer left by a deleted app likewise masquerades as the last build. The rule:
**better a loud error of absence than an old package impersonating a new one**. When `rm -rf` cannot
delete, it exits non-zero and packaging breaks at the first step (the script tier's 5 retries at
250 ms are not on this path); `win-unpacked` is deleted along with everything else — electron-builder
rewrites it wholesale each time, so deleting it costs nothing extra. Running `app-installer <id>`
alone does not pass through the `apps` tier; the generator only deletes its own single same-named
old package.

**Self-check** (`code/verify-installer.mjs`, with which `build-runtime` finishes) looks at six
things: whether the installer for the matching version exists, whether it resembles an NSIS wizard
(MZ header + NullsoftInst signature), whether the `.sha256` was written, whether the `win-unpacked`
main exe (`airship.exe`) is there, **whether the installer is pure runtime** (`resources/` holds only
`app.asar` and `elevate.exe` — no airship package of any kind), and **whether the runtime artifacts
have no render target and no launcher channel** (`out/renderer` must not exist; `launcher:` or
`airshipShell` must not appear in `out/main` or `out/preload`).

There is no code signing, so the first run gets stopped once by SmartScreen (TD-003). Electron and
electron-builder binaries come from npmmirror (the same-named environment variables are set in
`.npmrc` and explicitly in `build-runtime`).

## 13. Spec books and cases

Four tiers (Purpose → Requirement → Scenario → WHEN/THEN), every Scenario with a stable id (`BK-032`
style), **writing only observable results**: which sentence the UI displays, the exact error wording,
the command line handed to an external CLI, the shape of the file on disk. No implementation — no
class names, method names, or widget names. One Scenario ≤ 5 lines, pinning exactly one invariant.

Ids are stable handles: never reused, never renumbered; deleting is an explicit action that must
state why the contract no longer holds. Case titles start with the id, and `just casecov` takes the
two-way diff: an id in a book with no case = not implemented; a case wearing an id no book has =
private test (forbidden). UI looks never enter the books — that is the job of the `just shot`
screenshot walkthrough. An expectation you cannot turn into an executable criterion does not belong
in a book; record it in the matching section of this document.

The books number **23**: 7 on the runtime (backend / bridge / logging / runtime / storage / theme /
tray) + 2 in the app area (app-model / package) + 1 shared (textdecode) + 13 across the apps
(one each for ffmpeg / dago / life-game / svg-editor / s3 / icon, two for reader 〈shelf & reader +
library〉, five for wsld). Index at [specs/index.md](specs/index.md).

**Test doubles live in the SDK** (`TestAirship` and `mountUi` under `@airship/sdk/testing`), not in
the runtime's test directory: apps must not import the runtime, and neither may their cases —
otherwise "package self-ownership" is fake in tests, and an outside author copying the template out
gets no matching double. The doubles **may only implement methods that exist on the real API
surface**. Two lessons: a double's window once had `setAppUserModelId` (a method BrowserWindow simply
does not have), the case stayed green while the real machine did nothing (that is exactly how the
TD-001 fake-green happened); and `window.x?.()`-style optional chains swallow "method missing" into a
silent no-op — what is missing must be shouted, not skipped in silence.

jsdom has no 2D canvas: canvas-related criteria assert only text, state, and geometry numbers —
"it actually got painted" belongs to `just shot`. Mocking the entire `vi.mock('@airship/sdk', ...)`
erases the SDK's other exports along with it (already tripped: `useTheme` vanished into thin air);
for partial replacement use
`vi.mock('@airship/sdk', async (importOriginal) => ({ ...(await importOriginal()), ... }))`.

The cases' package fixture kit is in `src/runtime/tests/helpers/`: it projects the repo's real
manifests into package manifests and feeds them to the registration fixture (`setup.ts`), laying out
the active package table. The runtime registers command-line-passed packages at runtime, so without
this step every case querying the registry would run against an empty one — **an empty table does not
count as passing**, AP-008 pins this. Each run gets a fresh package root from `mkdtempSync` (which
lives in `node:fs`, not `node:os`), never reused per pid — on Windows `rmSync(force)` swallows
"could not delete", leaving a stale-format remnant package in place, and the scan would then "quietly
come up empty".

`templates/app/` is the sample others copy; it **does not participate** in `just casecov`'s two-way
diff and is not run by vitest either (both exclude it by directory name `templates`); only after
copying into `src/apps/<id>/` do these rules apply.

## 14. Settled and open

**Settled** (this runtime conversion):

- No more shell / launcher; in its place stands the airship runtime, nailed into
  `~\.airship\runtime` (per user, no admin rights).
- Apps install themselves (per-user installers), automatically finding the runtime at `AIRSHIP_PATH`
  or the fixed directory; after install, one shortcut remains as the launch program.
- Single runtime process + second-instance forwarding; the launch program is the shortcut (.lnk, not
  a stub exe).
- The settings page and the runtime-level theme switching retired as a family; themes are remembered
  per app, changed by the key in the SDK title bar (decision A).
- External-program discovery order `AIRSHIP_<NAME>_PATH` > PATH > known locations (the three tiers of
  decision B), implemented inside each app's bundled backend; the runtime side has no tool registry,
  and the manifest has no such column.
- Clean break: no legacy-data migration, no compatibility shims.

**Open** (details and rationale all in [todo.md](todo.md); only status markers here):

- TD-001 the shortcut (`.lnk`) still has no per-app AUMID; the window-identity half has landed
  (SH-010 / SH-034 / SH-035, see §3).
- TD-003 no code-signing certificate; TD-004 no auto-update pipeline; TD-005 wants the Inno Setup
  tier of polish.
- TD-006 memory reclaim across many windows (no symptom triggers this today).
- TD-008~010 the three blocks airship-wsld's original had and this round does not (registry mirror /
  byte-level live pull progress / its own settings page).
  (TD-007 run orchestration completed on 2026-11-20, book `airship-wsld-run.md`, ids RB-001~053
  minus the explicitly deleted 026 and 053.)
- TD-012 EPUB page-turn latency never sampled separately.
- TD-013 SDK standalone release and version negotiation; TD-014 package provenance trust and updates.

**Explicitly not doing**: stub exes, one process per app, legacy-data migration, a store and version
negotiation (tracked under TD-013/014); `iconPath` / `order` are rejected manifest fields and that
decision stands.

## 15. Glossary

- **runtime**: the shared Electron runtime (`@airship/runtime`) — installed once, used by all, with
  no UI of its own.
- **package / airship package**: an app's archive `<id>.airship` (a zip with a different extension),
  self-owning its documents and manifest.
- **bridge**: the `window.airship` face — the only entry through which an app touches the system.
- **host**: the DOM the SDK gives app windows (title bar / theme / insets / placeholder).
- **spec book**: the four-tier user-visible-contract document; cases are its shadow.
- **active package table**: the process-level Map holding only the packages this run's argv pointed
  at; it never scans disk.
