# app-model

## Purpose
The outward shape of an app and the rules for discovering it: the manifest is a file convention, missing pieces blow up at pack time and registration time, adding an app changes no runtime file.
Architecture rationale lives in [architecture](../../../docs/architecture.md) §7; this booklet pins the results.

### Requirement: An app is defined by the files in its directory, not by a list the runtime writes
#### Scenario: AP-001 One of the four files missing, and pack time says exactly which
- **WHEN** an app directory has no `app.ts`, no `index.html`, no `main.tsx`, or no source image
- **THEN** the error lists each missing file by name (`apps/<id>/index.html`, `apps/<id>/main.tsx`, `apps/<id>/icon.png`)
- **AND** the source image is that one `icon.png` only (svg / jpg / jpeg / webp retired 2026-11-26)
- **AND** no "half registered" state is left: any problem means no package is produced for this app

#### Scenario: AP-002 A retired source-image format left at the app directory root is named and refused at pack time
- **WHEN** an `icon.svg` (jpg / jpeg / webp / gif / bmp are in the same class) sits at the root of an app directory
- **THEN** packing fails, naming that file, stating that the source image is `icon.png` only and the author must re-export it with an external tool
- **AND** after adding `icon.png` and deleting the stale one, packing succeeds

#### Scenario: AP-003 The manifest does not write an id: the id is injected at pack time from the project name
- **WHEN** an `id` field appears in `app.ts`
- **THEN** pack time refuses it by name: the single source of the id is the project `package.json`'s `name` (in this repo, the app directory name), and that line should be deleted
- **AND** in the injected `manifest.json` the id equals the archive name; the id shape (`APP_ID_PATTERN`) passes the same judge at pack time and at registration time

#### Scenario: AP-004 App ids must not repeat
- **WHEN** a second manifest with the same id enters the same active package table
- **THEN** the registration error names the duplicated id and the offending path
- **AND** when the same id points at another archive it is refused, stating clearly where each of the two lives (SH-033)

#### Scenario: AP-015 Every real manifest passes the same shape judge
- **WHEN** the repo's eight `app.ts` files are projected into package manifests by the packing rules (id taken from the directory name) and run through the judge
- **THEN** not a single reason comes back, and every id fits the `APP_ID_PATTERN` shape
- **AND** the eight ids are mutually distinct

### Requirement: The manifest fields state only the app's own facts
#### Scenario: AP-006 The platforms field only uses recognized names; absent means all platforms
- **WHEN** a manifest writes `platforms: ['windows']`
- **THEN** on a machine that is not windows the app is judged unusable, with the reason stating which platforms it supports and what this machine is
- **AND** an app without `platforms` is judged usable on every platform; a platform name the runtime does not recognize errors at registration time

#### Scenario: AP-007 The manifest has no icon field and no order field
- **WHEN** reading the manifest types and the real manifests
- **THEN** no `iconPath`-style icon field and no `order`-style ranking field can be found
- **AND** the icon is a file, and display order is the runtime's, lexicographic by name

#### Scenario: AP-012 Default window size is a manifest field whose value must make sense
- **WHEN** a manifest writes `defaultWidth: 900` and `defaultHeight: 620`
- **THEN** registration accepts it, and the first window opens at exactly those two numbers (criteria in `src/runtime/specs/runtime.md` SH-015)
- **AND** writing `0`, a negative number, a fraction or a non-number errors outright at registration time, and the reason names which field and what value was received
- **AND** not writing them means the runtime's default sizes apply in full; the two fields are independently optional

### Requirement: The archives the command line points at are the app list
Rationale: the runtime neither globs the app directories at build time nor scans disk at run time (either would split "the list" from "what runs this time").
There is exactly one list, living in the main process's active package table; the renderer side asks it, and neither side scans anything on its own.

#### Scenario: AP-009 Display order is the runtime's; the apps themselves have no say
- **WHEN** taking the traversal order of the screenshot rig and of the registry reader
- **THEN** both iterate in lexicographic order of the app display names (locale-aware collation), and the app manifest has no ranking field and must not gain one

#### Scenario: AP-010 Adding an app changes no file in the runtime
- **WHEN** scanning the source of the runtime main process, the preload and the SDK
- **THEN** no literal of any concrete app id can be found, and no path like `apps/<id>/` either
- **AND** each app directory has its four required files; the id inside the archive name `<id>.airship` comes from the directory name, not from a manifest
- **AND** the entry document references `./main.tsx` by relative path (it resolves wherever the package is moved to, under whatever protocol)

### Requirement: A package must be able to leave this repository
Rationale: a package gets installed into another runtime and run there. If an app talks to the runtime's implementation directly, "package self-containment" is a lie —
that package can never leave this repo.

#### Scenario: AP-013 Apps never import the runtime's implementation, and the SDK imports neither the runtime nor any app
- **WHEN** scanning the import statements in each app and in the SDK
- **THEN** none points at `src/runtime/**` or `@airship/runtime`
- **AND** none in the SDK points inside a specific app package

#### Scenario: AP-014 There is exactly one CSP, injected at build time; app entry documents must not write their own
- **WHEN** reading `src/sdk/csp.ts` and the `index.html` of each app directory
- **THEN** the production one and the development one each have exactly one definition, and the injector picks by build-versus-development
- **AND** none of the eight apps' `index.html` contains a `Content-Security-Policy` line

#### Scenario: AP-016 Every zone is a real package, and the template copies out cleanly
- **WHEN** reading the `package.json` under each of: the runtime, the SDK, the CLI, the contract layer, the two shared packages, and the eight apps
- **THEN** all are present and every name carries the `@airship/` prefix; the SDK, CLI and contract declare public release, all the rest declare private
- **AND** in each app's `package.json`, SDK and react are listed under `devDependencies` — the machine needs neither installed at run time
- **AND** the root one declares only the workspaces and has no `scripts` (the justfile remains the single source of commands)
- **AND** nowhere in the repo do hand-written alias specifiers like `@shared/…`, `@sdk/…`, `@apps/…` remain

<!--
  AP-008 deleted 2026-11-19: the runtime no longer scans disk, so "the registry, the package root and the repo manifests agreeing on the same set"
  lost its subject — the active package table only holds the archives the command line points at, regardless of how many manifests the repo contains.
  AP-017 deleted 2026-11-24: the `net` capability bit retired as a family, the CSP narrowed to the pack-time and development tiers, and
  "widen outbound connections per the manifest tier" lost its subject — an app that needs an external service hands its requests to the
  backend process bundled in its package (backend.md), which is unrelated to the window document's CSP.
  AP-002 rewritten 2026-11-26: the source-image format narrowed to icon.png only, "putting two icons side by side" became impossible at the
  file-name level, and the criterion became "a retired format left at the directory root is named and refused".
  AP-003 rewritten 2026-11-27: AppMeta no longer declares id — writing it twice invites divergence, so the single source collapsed onto the
  project package.json's name (the directory name in this repo), injected into manifest.json at pack time; the cross-check "manifest id
  disagrees with the directory name" retired together with the field.
  AP-005 deleted 2026-11-27: the manifest no longer declares external tools (the tools field retired as a family); the check
  "tool names must match the table" lost its subject — external commands are found and run by the app's own backend process.
  AP-011 deleted 2026-11-27: the capabilities family retired, and "whichever host resource you use, you must declare that capability" lost its subject.
  Numbers are never reused or renumbered.
-->
