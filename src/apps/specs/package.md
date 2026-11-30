# package

## Purpose
What an airship package looks like on disk: it is a **zip archive** named `<id>.airship`, whose entry names are the in-package paths.
This booklet pins the shape of the id, the manifest fields, the boundary on in-package references, what a refused direct-run registration leaves behind,
and how the app installer finds the runtime, what it leaves after install and what uninstall takes away.
The rationale and the implementation of the criteria live in [architecture](../../../docs/architecture.md) §7.3, §9, §12;
the not-yet-done part (standalone SDK release, package provenance trust and updates) is in [todo](../../../docs/todo.md) TD-013 and TD-014.

### Requirement: A package is a self-describing archive; the file name is set by the id
Rationale: the id doubles as the package file-name stem, the data directory name under `~\.airship\data`, the segment in `airship://<id>/…`,
and a command-line token in `relaunchCommand` — the hard character demands of all these uses stack up into
exactly the shape below (the four bad spellings found by testing are annotated in the comments of `src/shared/app.ts`).

#### Scenario: PK-001 an id failing the shape check gets the rule read back at pack time
- **WHEN** the manifest writes `id: "墨读"`, or `"Life"`, `"a b"`, `"a%20b"`
- **THEN** packing fails with the reason readable verbatim as 「id "墨读" has a bad shape: 1 to 32 characters, starting with a lowercase letter, then lowercase letters, digits and hyphens only」
- **AND** the same sentence explains that the display name goes in the `name` field, which is unrestricted
- **AND** the runtime side reads manifests through the same judge, and the reason it produces is verbatim identical to the packer's sentence

#### Scenario: PK-002 An unreadable manifest means failure, not "there is no app"
- **WHEN** the build output has no `manifest.json`, or that file is not valid JSON
- **THEN** packing fails, naming the file and whether it is missing or unparseable (carrying the parser's own message when unparseable)
- **AND** no half-finished archive is left in the output root

#### Scenario: PK-003 The package format must match the one tier the runtime recognizes
- **WHEN** the manifest writes `schemaVersion` as `2`
- **THEN** packing fails, reading 「manifest schemaVersion: only 1 is recognized, got 2」and explaining that the runtime's version must be aligned first
- **AND** a missing or non-string `sdkVersion` fails at pack time too, naming sdkVersion

### Requirement: The manifest states only the app's own facts
Rationale: same reason as AP-007 — the icon is a file and ordering is a relation between apps; neither is something a single app can decide.

#### Scenario: PK-004 The manifest has no icon field and no order field
- **WHEN** the manifest contains `iconPath`, `icon` or `order`
- **THEN** packing fails, explaining that the icon is the one file at the archive root and display order is the runtime's, lexicographic by name
- **AND** with no `icon.png` at the root it reads 「the package is missing its icon icon.png: the root source image is that one png」
- **AND** when a retired source-image format (`icon.svg` / `icon.jpg` / `icon.jpeg` / `icon.webp` / `icon.gif` / `icon.bmp`) shows up at the root, those entry names are called out and refused
- **AND** `icon.ico` is the shell icon of PK-036, not a source image; sitting next to `icon.png` at the root is the normal shape

#### Scenario: PK-005 The manifest must not carry keys the runtime does not recognize
- **WHEN** the manifest writes a key outside the allowed fields, for example `author`
- **THEN** packing fails with the reason 「the manifest has a key the runtime does not recognize: "author"」
- **AND** a missing or empty `name` or `description`, or a `defaultWidth` that is not a positive integer, each fail at pack time, naming which field and what was received

### Requirement: The bundled backend program enters the package by convention; the archive root holds exactly one `backend.js`
Rationale: the backend is not a manifest field — whether it exists is a fact of the package's shape. The source project lays
one `backend.ts` or `backend.js` flat in the app directory (present at exactly one place), and the packing pipeline compiles it into the archive-root `backend.js`;
the runtime spawns a process only when it sees that entry (the channel-side contract lives in `src/runtime/specs/backend.md`).

#### Scenario: PK-040 With a backend entry in the app directory, the built package root has `backend.js`
- **WHEN** the app directory has `backend.ts` (or `backend.js`), and the packing pipeline compiles and packs it
- **THEN** the archive root has a `backend.js` entry, and it is compiled JS (`fork` eats a real file on disk; an uncompiled TS must not lie inside the package)
- **AND** with no such file in the app directory the archive root carries no `backend.js` — no manifest key expresses it

#### Scenario: PK-041 With both `backend.ts` and `backend.js` present, build time fails loudly
- **WHEN** both backend entries exist in the app directory at once
- **THEN** packing fails with the reason readable verbatim as 「exactly one backend entry: both backend.ts and backend.js exist — keep one; this file organizes its own directory」

### Requirement: The package root also carries an icon the Windows shell can read
Rationale: the shell (the taskbar button, the pinned icon) reads icons only from filesystem paths — not asar, not `airship://`,
and not the format of the source image inside the package. For "one self-contained archive" to hold on a real machine, the icon must ship with the package (the window-side usage lives in runtime.md SH-034).

#### Scenario: PK-036 The built package root contains `icon.ico`
- **WHEN** packing completes and the archive entries are listed
- **THEN** the root has `icon.ico`; that multi-size (16~256) ico is stored in the app directory and moved into the build output together with the source image
- **AND** packing converts nothing: on a machine without an icon-conversion toolchain the built root still has it
- **AND** the app installer shortcut uses exactly this in-package copy (extracted into the install directory); the installer no longer converts a second one

#### Scenario: PK-039 `icon.ico` is authored in advance; when missing, fail loudly
- **WHEN** the build output has the source image but no `icon.ico`
- **THEN** packing fails with the reason readable verbatim as 「no icon.ico at the package root: the shell icon for the taskbar and the shortcut is read from disk as a real .ico」
- **AND** after adding a multi-size `icon.ico` packing succeeds, the root carries it, and it does not count as a second icon

### Requirement: Things inside a package may only reference each other within the package
Rationale: the package must run offline on someone else's machine; what gets installed on the machine may depend on neither the network nor the shape of the runtime's directory tree.

#### Scenario: PK-006 A reference from the entry pointing outside the package does not escape pack time
- **WHEN** the entry html's `src` or `href` is `http(s)://…`, `//cdn…`, an absolute path starting with `/`, or a `../…` that resolves outside the archive root
- **THEN** packing fails, reading the offending reference verbatim and explaining that the package must carry everything itself
- **AND** inline references such as `data:` and `blob:` pass, and anchors `#…` pass

#### Scenario: PK-007 A refused registration writes not a single byte to disk
- **WHEN** an archive the command line points at fails validation (the manifest cannot be read, or the entry file is missing) and registration is refused
- **THEN** not one byte of that archive changes, and no leftovers ending in `.tmp-` or `.prev-` appear in the directory
- **AND** registration is a read-only judgement: however many failures occur, nothing is written into the directory that holds the package

### Requirement: The package's document surface reaches only its own one package
Rationale: `airship://<id>/<relative path>` is the package's only readable file surface.
Reachability must be pinned inside that one archive: out-of-bounds entry names are refused outright, and there is no "strip the prefix and try again" fallback.

#### Scenario: PK-014 Out-of-bounds reads and unregistered reads each get their own sentence
- **WHEN** someone requests `airship://airship-life-game/../../windows/win.ini`, or requests an id that was never registered
- **THEN** the former resolves to no entry outside the package (all three spellings `..`, `%2e%2e` and backslash were verified), and the latter reads 「No such registered app: <id>」
- **AND** neither reaches any content outside the package, and neither falls back to the entry document

### Requirement: The app installer finds the runtime itself and leaves one shortcut after install
Rationale: the runtime and the apps land in the same tree — the runtime installs to `~\.airship\runtime`, apps to `~\.airship\apps\<id>\`
(both per-user, no administrator, PK-035); data is the third family `~\.airship\data\<id>\`, managed by the runtime (see `src/runtime/specs/storage.md`).
The installer is generated from the archive by `code/make-app-installer.mjs`; the UI phrasing is baked into the script at generation time from the contract layer.
Real-machine walkthroughs of install and uninstall belong to `just app-installer`; what is pinned here are the criteria readable in the generated installer script.

#### Scenario: PK-031 Runtime lookup runs in order; when nothing is found, read the sentence and refuse to install
- **WHEN** the installer starts and `AIRSHIP_PATH` points at a directory containing `airship.exe`, or it is unset but the fixed directory has one
- **THEN** the first one found wins; when both miss, read 「airship runtime not found: install the runtime first (it lives at %USERPROFILE%\.airship\runtime), or point AIRSHIP_PATH at its directory.」
- **AND** it aborts right after, writing not a single file

#### Scenario: PK-032 The install location and the shortcut's command line
- **WHEN** installation completes
- **THEN** the archive lands at `~\.airship\apps\<id>\<id>.airship`, the desktop shortcut targets the `airship.exe` in that runtime directory, its argument is the archive's absolute path, and both segments are quoted
- **AND** the shortcut's icon is the `icon.ico` from inside the package (the copy PK-036 ships along), not the runtime's icon

#### Scenario: PK-033 The welcome page reads the install location; a package with a backend reads one capability sentence
- **WHEN** the installer opens
- **THEN** the welcome page reads the app name and the install directory, and installation begins only after clicking Next
- **AND** the retired 「它要的能力」 line appears nowhere on the page — the welcome page has only the location sentence and the backend sentence
- **AND** for an archive whose root carries `backend.js` (PK-040), the welcome page reads one line 「runs its bundled backend program」(verbatim from `BACKEND_PHRASE`, baked into the script at generation time)

#### Scenario: PK-034 Uninstall deletes the archive and keeps the data
- **WHEN** the uninstall runs from the Control Panel entry or from the uninstaller in the install directory
- **THEN** the install directory (archive, icon, uninstaller) and the desktop shortcut are removed
- **AND** the settings and data under `~\.airship\data\<id>` are untouched byte for byte — the path segment `.airship\data` cannot be read anywhere in the install script

#### Scenario: PK-035 Both installers install into ~/.airship, neither asks for administrator rights
- **WHEN** reading the generated app installer script and the runtime's installer configuration
- **THEN** the app one has `RequestExecutionLevel user` and lands at `$PROFILE\.airship\apps\<id>`; the runtime one has perMachine false, its location pinned to `$PROFILE\.airship\runtime` with no directory change offered
- **AND** the runtime one forces the install mode to "current user" — no "install for all users" option ever appears, so there is no split where files land under `$PROFILE` while the uninstall entry is written to HKLM
- **AND** before the install-mode step, the runtime one also writes the same fixed directory into the install-location registry key the template reads — the directory the wizard reads and the directory the files actually land in are the same
- **AND** neither installer writes anything to `Program Files`, and the runtime installer carries no app archives

#### Scenario: PK-042 Installer prose ships in two tongues; the language dialog picks what is read
- **WHEN** reading the generated app installer script and the runtime's `build/installer.nsh`
- **THEN** the welcome title, the welcome body and the runtime-not-found sentence each ride as a SimpChinese + English `LangString` pair, SimpChinese declared first — a silent run shows no dialog and speaks that default
- **AND** for a package with a backend the Chinese capability line reads 「会运行随包自带的后端程序。」 (verbatim from `BACKEND_PHRASE.zh`, baked at generation time; PK-031/PK-033's English sentences stay as pinned)

<!--
  PK-027~030 deleted 2026-11-19: the first-run capability confirmation card for unfamiliar direct-run packages retired
  (user feedback: a card popping up before a double-clicked app was too annoying).
  Authorization moved to install time, done once — the app installer reads its capability list before installing (PK-033), and after install
  double-clicking the shortcut opens the window directly, no question asked. The runConfirm service, run-confirm.json, and the contract-layer
  runConfirmMessage/runConfirmDetail/runDeclined were deleted together.
  PK-008~013 deleted 2026-11-19: the runtime no longer scans disk to discover apps; packages are handed in by the command line (SH-030~033),
  and the whole family of two package roots, priority shadowing and AIRSHIP_APPS_ROOT lost its subject.
  PK-015~019, PK-021~026 deleted 2026-11-19: drag-to-install and launcher-side uninstall retired;
  install and uninstall are now carried by each app's own installer (PK-031~035).
  PK-037~038 deleted 2026-11-23: the backend manifest field and the backend capability bit retired as a family (the capability bit granted
  authorization over host resources, while shipping a piece of Node code is a constituent of the package itself),
  replaced by the src/backend.ts|js → archive-root backend.js convention (PK-040~041).
  One clause of PK-004, "more than one icon at the archive root", was deleted 2026-11-26: the source-image format narrowed to icon.png only
  (svg / jpg / jpeg / webp retired the same day); once the name is pinned, a second file of the same name cannot exist at that level, so the criterion
  lost its subject. It was rewritten into two clauses each reading one sentence: "icon.png missing" and "a retired format shows up".
  PK-007 used to read "after a failed install the old package is still intact"; it is now rewritten as the read-only judgement of direct-run registration.
  PK-033's original "read the capability list before installing" was rewritten 2026-11-27 as the capabilities family retired: the renderer has no
  sandbox, so reading that list would have blocked nothing; the welcome page keeps only the location sentence and the backend sentence.
  Numbers are stable handles — a rewrite does not mint a new number.
  PK-020 deleted 2026-11-07: the runtime installer became pure runtime, carrying no apps, so the whole "factory root" family retired.
  Numbers are never reused or renumbered, per the rule.
-->
