# airship

airship is a set of tools that live on your own computer: one shared **Airship Runtime** (an Electron runtime
you install once and all of this user's apps share, like a JVM / .NET) plus a small **builder** that turns a
standard Electron app into an installable app directory wrapped in a per-user installer.

It addresses the age-old problem with personal tools: every new little tool means installing another Electron,
opening another repo, configuring the build again — and after two uses you can't be bothered to open it. In
airship, the runtime is installed once, and each tool is **a small app that installs itself and leaves a
shortcut behind**.

## The 0.5 model

**An airship app is a standard Electron app.** You develop it with whatever Electron scaffolding you already
use (electron-vite, Electron Forge, or plain JS like the sample `airship-hello`). There is no airship SDK, no
host DOM, no preload bridge: your main process, preload, renderer and window chrome are your own. If
`electron <dir>` runs it, airship can build and install it — without changing a line of app code.

**The builder only builds and stages.** `airship build` validates the app directory, copies it into
`<out>/<id>/` and writes `airship.json` at that directory's root (projected from your `package.json` + an
optional `platforms` field). There is no archive layer and no extraction at launch: the installed app directory
is the build output itself.

**The runtime is a shared Electron install with a thin launcher.** It installs once, to
`~\.airship\runtime` (inside your own profile, no admin rights). When you double-click an app shortcut it
validates the app-root `airship.json`, points `app.getPath('userData')` at `~\.airship\data\<id>`, gives the
window its own Windows taskbar identity and icon, and then runs the app's own main entry straight from the
installed directory `~\.airship\apps\<id>`. The runtime knows no specific app and carries no app code.

**One app, one process tree.** Each launched app is its own Electron app (no cross-app shared process, no
single-instance forwarding). Multiple apps share the installed runtime files and nothing else.

Data lives under `~\.airship\data\<id>\`; uninstalling an app removes only its install directory, shortcuts and
uninstall entry — this data is **left alone**.

## What's inside

| | Name | What it does |
| --- | --- | --- |
| `src/apps/*` | apps | Explicit Electron projects (`package.json` with `electron`, `@airship/cli`, app deps and `build`/`start` scripts): React apps built by `airship build` into `dist/`, plus the plain-JS sample `airship-hello` |
| `src/cli` | `@airship/cli` | `airship build` (React app build + stage) and `airship installer` |
| `src/runtime` | `@airship/runtime` | Shared runtime / launcher |
| `src/shared/contract` | `@airship/contract` | App shape rules shared by builder and runtime |
| `src/shared/app-kit` | `@airship/app-kit` | Private shared app-side shell for our own apps (renderer host, auto theme/language, IPC bridge, settings, dialogs, backend process) |
| `src/shared/components` | `@airship/components` | Private shared component library (Radix + Tailwind) |
| `src/shared/textdecode` | `@airship/textdecode` | Private shared text-decoding helper |

## How to use it

1. **Install the runtime**: double-click `airship-runtime-Setup-<version>-x64.exe`; it installs into
   `~\.airship\runtime` (no admin rights, per Windows user). It has no UI and no shortcut of its own.
2. **Install an app**: double-click the app's `<id>-Setup-<version>.exe`. It looks for the runtime
   (`AIRSHIP_PATH`, otherwise `~\.airship\runtime`), lays the built app directory into `~\.airship\apps\<id>\`
   and creates Desktop + Start Menu shortcuts pointing at `Airship Runtime.exe` with that directory and the
   app's `icon.ico`.
3. **Open an app**: double-click the shortcut — the window opens directly, no confirmation gates.

There is no code signing, so the first run gets stopped once by SmartScreen — click "Run anyway".

## Want to write your own app

Build a normal Electron app directory that `electron <dir>` (or your built production output) can launch:
`package.json` with `name` (the app id, lowercase letters/digits/hyphens), `productName`, `version`, `main`,
your built main/preload/renderer, the production `node_modules` it needs, and an optional multi-size `icon.ico`
at the directory root. Optionally add an `airship.json` with only `platforms` (`windows` / `macos` / `linux`).

Then build and wrap it — in this repo or from npm:

```bash
airship build <app-dir> --out dist-apps       # stages dist-apps/<id>/ with the projected airship.json
airship installer dist-apps/<id>              # wraps that directory in an NSIS installer
```

In this repo the sample app runs with:

```bash
just build-apps                            # builds and stages src/apps/* into dist-apps/<id>/
just shot airship-hello                    # launches the staged app under the runtime and screenshots it
just app-installer airship-hello           # produces release/apps/airship-hello-Setup-<version>.exe
```

No file on the runtime side changes when you add an app.

## Developing this repo

Requires Windows, Node.js `^20.19.0 || >=22.12.0`, [pnpm](https://pnpm.io/), [just](https://github.com/casey/just), and Git Bash:

```bash
pnpm install
just build-apps    # builds and stages the sample app into dist-apps/
just compile       # builds the runtime main process
just dev dago              # Vite dev server + Electron for a React app
just start airship-hello   # runs the staged app under the runtime
just check         # typecheck + unit tests
just build         # runtime installer + app installers
```

`just` with no argument lists all recipes; [justfile](justfile) is the single source of truth for repo commands
(the root `package.json` has no `scripts`; each app's own `package.json` carries standard Electron `build` / `start`
scripts and depends on `@airship/cli`). Third-party dependency versions live in the `catalog` section of
[pnpm-workspace.yaml](pnpm-workspace.yaml); workspace manifests reference them as `catalog:` and internal packages
as `workspace:*` / `workspace:^`.

To go deeper: the instructions for agents are in [AGENTS.md](AGENTS.md); the architecture rationale is in
[docs/architecture.md](docs/architecture.md); version numbering is in [docs/version.md](docs/version.md).

## License

MIT, see [LICENSE](LICENSE).
