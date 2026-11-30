# airship

airship is a set of tools that live on your own computer: one shared **airship runtime** (an Electron runtime you install once and all of this user's apps share, like a JVM / .NET), with eight apps hanging off it, each doing one job — reading ebooks, ticking off todos, running the game of life, orchestrating FFmpeg, watching WSL containers, editing SVG, browsing S3 object storage, producing an icon.

It addresses the age-old problem with personal tools: every new little tool means installing another Electron, opening another repo, configuring the build again — and after two uses you can't be bothered to open it. In airship, the runtime is installed once, and each tool is **a small package that installs itself and leaves a shortcut behind**.

## Three basic ideas

**The runtime and the apps are separate things.** The runtime installs once, nailed to `~\.airship\runtime` (inside your own profile, no admin rights). An app is packaged as `<id>.airship` (really a zip with a different extension) and installed by **its own installer** into `~\.airship\apps\<id>\` in the same tree (also no admin rights), leaving a shortcut on the Desktop and in the Start menu. The shortcut's target is the runtime's `airship.exe` plus that package's path — double-click it and the runtime opens this app's window.

**The runtime knows no specific app.** Which packages to run is decided by the command line (`airship.exe <id>.airship`, several can be passed at once): register one, open one window. The installer artifacts contain not a single line of app code, and the runtime itself has no UI. So adding, updating, or removing an app never requires rebuilding the runtime installer — the runtime is pure, the apps are bolted on.

**One app, one window, one renderer process.** An app can touch the system only through the one face of `window.airship`: calls carry an app identity injected by the runtime, and the main process re-checks it against the sender window; anything impersonating another app is refused with a readable reason. Thus changing one app says nothing to the other seven, and one app crashing does not take others down. Multiple apps share **one runtime process**: a second launch forwards the package path to the instance already running; same id + same package just raises the existing window to the front.

Data is centrally hosted by the runtime in each app's own directory (`~\.airship\data\<id>\`). Uninstalling an app removes only its install directory, shortcuts, and uninstall entry — this data is **left alone**.

## What's inside

| | Name | What it does |
| --- | --- | --- |
| `airship-reader` | Reader | EPUB / MOBI ebook shelf and reader |
| `airship-dago` | Dago | What needs doing today — just tick it off |
| `airship-life-game` | Life Game | Conway's game of life on a 100 / 200 / 300 grid |
| `airship-ffmpeg` | FFmpeg | FFmpeg orchestrator: pick streams, add processing chains, review the command, run the queue |
| `airship-wsld` | WSLD | Graphical shell for WSL containers and images (Windows only) |
| `airship-svg-editor` | SVG Editor | SVG workbench: shapes and paths, boolean ops, SVG/PNG export |
| `airship-s3` | S3 | Connect to S3-compatible object storage: browse, upload/download, preview, delete |
| `airship-icon` | Icon Helper | Give it an SVG, get out an `icon.png` and a seven-frame `icon.ico` |

## How to use it

1. **Install the runtime**: double-click `airship-runtime-Setup-<version>-x64.exe`; it always installs into `~\.airship\runtime` (no admin rights; each Windows user installs their own copy). Afterwards there is no UI and no shortcut — the runtime runs behind the scenes when you double-click an app shortcut; it is not something you open on its own.
2. **Install an app**: double-click the app's `<id>-Setup-<version>.exe`. It first looks for the runtime (the `AIRSHIP_PATH` environment variable wins, otherwise `~\.airship\runtime`); if it can't find one it aborts after printing "airship runtime not found". If it finds one, it places the package into `~\.airship\apps\<id>\` and sets up the shortcuts.
3. **Open an app**: double-click the Desktop or Start-menu shortcut and the window opens directly — there are no confirmation gates at runtime; authorization happens once, at install time.

There is no code signing, so the first run gets stopped once by SmartScreen — click "Run anyway".

## Want to write your own app

Made from the template; no file on the runtime side needs to change:

```bash
just new-app hello "Hello App"   # copies templates/app → src/apps/hello
# change three places: app.ts (the app's manifest), the stylesheet, the spec book
just build-apps                  # produces dist-apps/hello.airship
just app-installer hello         # produces release/apps/hello-Setup-<version>.exe
```

The app's face toward the runtime is the SDK: the title bar, theme application, window insets, and placeholder are all managed by the host; the author only writes the body. To drive external programs on this machine, ship a backend (`backend.ts`) with the package and discover/launch them there — the runtime knows no specific tool. The manifest only states "this app's own facts"; no icon path, ordering, or other presentational fields. The three theme tiers (light / dark / follow system) are changed by the key in the title bar, remembered per app.

## Developing this repo

Requires Windows, Node.js `^20.19.0 || >=22.12.0`, [just](https://github.com/casey/just), and Git Bash:

```bash
npm install
just dev life   # run that one app directly; code hot-reloads (docs via the dev server, manifest and icon via the package)
just build      # runtime installer + app packages (the artifacts never contain each other)
just check      # types + unit tests + book/case diff
```

`just` with no argument lists all recipes; [justfile](justfile) is the single source of truth for commands (there are no `scripts` in `package.json`).

Every feature has a spec book before it is touched: four tiers, each scenario with a stable id, only observable results (what sentence the UI displays, what shape the file on disk has); implementation details are never written. Case titles start with the same id, and `just casecov` takes a two-way diff, so both "promised in the book but not built" and "silently tested but never promised" fail the check. UI looks never enter the books — that is the job of the per-window `just shot` screenshot walkthrough.

To go deeper: the instructions for agents are in [AGENTS.md](AGENTS.md); the architecture rationale and the seven invariants are in [docs/architecture.md](docs/architecture.md); the index of user-visible contracts is in [docs/specs/index.md](docs/specs/index.md).

## License

MIT, see [LICENSE](LICENSE).
