# Fluyt

fluyt is a set of tools that live on your own computer: one shared **Fluyt Runtime** (an Electron runtime
you install once and all of this user's apps share, like a JVM / .NET) plus a small **builder** that turns a
standard Electron app into an installable app directory. The runtime package also carries **Fluyt Shop**,
the app that installs, updates and removes every other app from a software source (Windows lays it into the
user's tree during install; Linux seeds it on Shop's first launch). Windows and Linux (Debian family /
freedesktop desktops) are supported.

It addresses the age-old problem with personal tools: every new little tool means installing another Electron,
opening another repo, configuring the build again — and after two uses you can't be bothered to open it. In
fluyt, the runtime is installed once, and each tool is **a small app that installs from the shop and leaves a
launcher behind**.

## The 0.5 model

**An fluyt app is a standard Electron app.** You develop it with whatever Electron scaffolding you already
use (electron-vite, Electron Forge, or plain JS like the sample `fluyt-hello`). There is no fluyt SDK, no
host DOM, no preload bridge: your main process, preload, renderer and window chrome are your own. If
`electron <dir>` runs it, fluyt can build and install it — without changing a line of app code.

**The builder only builds and stages.** `fluyt build` validates the app directory, copies it into
`<out>/<id>/` and writes `fluyt.json` at that directory's root (projected from your `package.json` + an
optional `platforms` field). There is no archive layer and no extraction at launch: the installed app directory
is the build output itself.

**The runtime is a shared Electron install with a thin launcher.** It installs once: on Windows to
`~/.fluyt/runtime` (inside your own profile, no admin rights); on Linux from a system `.deb` into `/opt/fluyt`
with `/usr/bin/fluyt-runtime` and application launchers (one admin authentication for the runtime package).
When you open an app from its launcher it validates the app-root `fluyt.json`, points
`app.getPath('userData')` at `~/.fluyt/data/<id>`, gives the window its own identity and icon (Windows
taskbar identity / Linux `.desktop` name), and then runs the app's own main entry straight from the installed
directory `~/.fluyt/apps/<id>`. The runtime executable knows no specific app and carries no app code; the
runtime package only carries Fluyt Shop as a first-install seed: the Windows installer moves the bundled
payload into `~/.fluyt/apps/fluyt-shop`, and on Linux `/usr/bin/fluyt-shop` copies the
`/usr/share/fluyt/fluyt-shop` seed there on first launch (an existing Shop is kept).

**One app, one process tree.** Each launched app is its own Electron app (no cross-app shared process, no
single-instance forwarding). Multiple apps share the installed runtime files and nothing else.

Data lives under `~/.fluyt/data/<id>/`; uninstalling an app removes only its install directory, launchers and
uninstall entry — this data is **left alone**.

## What's inside

| | Name | What it does |
| --- | --- | --- |
| `src/apps/*` | apps | Explicit Electron projects (`package.json` with `electron`, `@fluyt/cli`, app deps and `build`/`start` scripts): React apps built by `fluyt build` into `dist/`, plus the plain-JS sample `fluyt-hello` |
| `src/cli` | `@fluyt/cli` | `fluyt build` (React app build + stage) and `fluyt dev` |
| `src/runtime` | `@fluyt/runtime` | Shared runtime / launcher |
| `src/shared/contract` | `@fluyt/contract` | App shape rules shared by builder and runtime |
| `src/shared/app-kit` | `@fluyt/app-kit` | Private shared app-side shell for our own apps (renderer host, auto theme/language, IPC bridge, settings, dialogs, backend process) |
| `src/shared/components` | `@fluyt/components` | Private shared component library (Radix + Tailwind) |
| `src/shared/textdecode` | `@fluyt/textdecode` | Private shared text-decoding helper |

## How to use it

On Windows:

1. **Install the runtime**: double-click `fluyt-runtime-Setup-<version>-x64.exe`; it installs into
   `~/.fluyt/runtime` (no admin rights, per Windows user). It also installs **Fluyt Shop** into
   `~/.fluyt/apps/fluyt-shop` on first install (keeping an existing Shop) and creates its Desktop + Start
   Menu shortcuts.
2. **Install apps**: open **Fluyt Shop** from its shortcut, browse the tap and install any app. Shop lays
   each app directory into `~/.fluyt/apps/<id>/` and creates its Desktop + Start Menu shortcuts.
3. **Open an app**: double-click the shortcut — the window opens directly, no confirmation gates.

On Linux (Debian family; one admin authentication for the runtime package, per-user apps/data need no root):

1. **Install the runtime**: install the `.deb` package:
   ```bash
   sudo apt install ./fluyt-runtime_<debian-version>_amd64.deb
   ```
   Semver prereleases use `~` in the Debian version (for example `0.5.0-rc1` is `0.5.0~rc1`). The package
   lays the shared runtime into `/opt/fluyt`, provides `/usr/bin/fluyt-runtime`, and installs the Fluyt Shop
   application launcher. On Shop's first launch, `/usr/bin/fluyt-shop` seeds Fluyt Shop into the current
   user's `~/.fluyt/apps/fluyt-shop` (keeping an existing Shop); per-user apps and data stay under
   `~/.fluyt`.
2. **Install apps**: open **Fluyt Shop** from the applications launcher, browse the tap and install any app.
   Shop lays each app directory into `~/.fluyt/apps/<id>/` and writes `fluyt-<id>.desktop` launchers into
   `~/.local/share/applications` and the user's desktop directory.
3. **Open an app**: start it from the desktop/application launcher — the window opens directly.

Runtime upgrades from inside Shop download the new `.deb` and install it through `pkexec`/`dpkg`, so they
ask for system authorization (polkit / `pkexec` required) and reopen Shop when finished.

There is no code signing, so on Windows the first run gets stopped once by SmartScreen — click "Run anyway".

## Want to write your own app

Build a normal Electron app directory that `electron <dir>` (or your built production output) can launch:
`package.json` with `name` (the app id, lowercase letters/digits/hyphens), `productName`, `version`, `main`,
your built main/preload/renderer, the production `node_modules` it needs, an optional multi-size `icon.ico`
for Windows, and an optional `icon.png` (e.g. 512×512) for Linux at the directory root. Optionally add an
`fluyt.json` with only `platforms` (`windows` / `macos` / `linux`).

Then build and stage it — in this repo or from npm:

```bash
fluyt build <app-dir> --out dist-apps       # stages dist-apps/<id>/ with the projected fluyt.json
```

Apps are installed from Fluyt Shop (whose tap entries are produced by the release tooling); there is no
standalone per-app installer. In this repo the sample app runs with:

```bash
just build-apps                            # builds and stages src/apps/* into dist-apps/<id>/
just shot fluyt-hello                    # launches the staged app under the runtime and screenshots it
```

No file on the runtime side changes when you add an app.

## Developing this repo

Requires Windows or Linux, Node.js `^20.19.0 || >=22.12.0`, [pnpm](https://pnpm.io/), [just](https://github.com/casey/just), and `dpkg-deb` on Linux (part of Debian's `dpkg`, used to build the `.deb` runtime package):

```bash
pnpm install
just build-apps    # builds and stages the sample app into dist-apps/
just compile       # builds the runtime main process
just dev dago              # Vite dev server + Electron for a React app
just start fluyt-hello   # runs the staged app under the runtime
just check         # typecheck + unit tests
just build         # runtime package (Windows NSIS .exe / Linux .deb) with bundled Fluyt Shop payload
```

`just` with no argument lists all recipes; [justfile](justfile) is the single source of truth for repo commands
(the root `package.json` has no `scripts`; each app's own `package.json` carries standard Electron `build` / `start`
scripts and depends on `@fluyt/cli`). Third-party dependency versions live in the `catalog` section of
[pnpm-workspace.yaml](pnpm-workspace.yaml); workspace manifests reference them as `catalog:` and internal packages
as `workspace:*` / `workspace:^`.

To go deeper: the instructions for agents are in [AGENTS.md](AGENTS.md); the architecture rationale is in
[docs/architecture.md](docs/architecture.md); version numbering is in [docs/version.md](docs/version.md).

## License

MIT, see [LICENSE](LICENSE).
