# runtime

## Purpose
Windows and direct runs: the runtime has no UI of its own, which packages run is
decided by the command line; the one-app-one-window rules, and window state
being remembered per app. What each app does inside its own window is not here
(see `src/apps/airship-ffmpeg/specs/airship-ffmpeg.md`,
`src/apps/airship-reader/specs/airship-reader.md`, etc.); title-bar and theme
presentation is in `theme.md`; cross-process call rules are in `bridge.md`.

> Expectations observable only on a real machine (single-instance lock and
> second-instance forwarding timing, one app crashing without taking others
> down) are recorded in [architecture](../../../docs/architecture.md) §3, not
> padded into this booklet.

### Requirement: the runtime only runs packages handed in by the command line
The runtime has no launcher and no grid: `airship.exe <id>.airship` registers one,
opens one window, and several archives may be handed in at once. The active
package table is process-level and dies with the process; which packages run
next is decided by the next argv.

#### Scenario: SH-030 started with no package path, it reads the usage line and opens no UI
- **WHEN** the command line has no argument ending in `.airship`
- **THEN** it reads "airship runtime opens no window of its own: hand it a package path (airship.exe <id>.airship), or install an app and use its shortcut."
- **AND** the resolved package-path list is empty and not one open-window request is sent

#### Scenario: SH-031 relative package paths resolve against the handing side's cwd
- **WHEN** a second instance forwards a relative package path whose cwd differs from the first instance's
- **THEN** the resolved absolute path is built from the forwarding side's cwd
- **AND** absolute paths (handed in by shortcuts) stay as given, unaffected by cwd

#### Scenario: SH-032 a rejected package is refused line by line, never a silently missing window
- **WHEN** an archive handed in by the command line has an unreadable manifest or a missing entry file
- **THEN** "This package cannot run: <file name>" is readable, followed by one "which archive: why" line per problem
- **AND** the judgment is the same one the packaging side uses — direct runs are not judged more leniently

#### Scenario: SH-033 same id + same archive focuses, same id + different archive is refused
- **WHEN** airship-life-game is already in the active package table and the same archive is handed in again
- **THEN** the table's existing entry comes back, the window action is "focus the existing window", and there is always exactly one live airship-life-game window
- **AND** handing in a different archive under the same id is refused, reading "Another archive already runs under this id: airship-life-game is using <old path>, this one handed in <new path>. Close its window first, then run this one."

### Requirement: one app one window, and windows live apart
The window is the isolation unit: one per app at most, and closing it must clean
up everything hanging under it. The taskbar button's identity, icon and relaunch
action are all applied **per window** — the process-level one would fuse eight
apps into a single button.

#### Scenario: SH-007 when the window is gone, ownership is released with it
- **WHEN** an app's window closes
- **THEN** its webContents no longer resolves to an owner (`ownerOfContents` returns empty)
- **AND** the ledger no longer counts it as an open app, and a new window may be opened

#### Scenario: SH-010 each app is its own entry in the taskbar
- **WHEN** an app window's taskbar identity is inspected
- **THEN** the identity is `dev.xyzwp.airship.<app id>`, and two apps' identities necessarily differ
- **AND** every identity carries the app id suffix: the runtime has no window of its own, so there is no second identity without a suffix

#### Scenario: SH-034 the pinned taskbar button carries the app's own icon
- **WHEN** a package that ships its own `icon.ico` (PK-036) opens a window
- **THEN** the icon handed to the shell is the on-disk `~\.airship\icons\<id>.ico`, byte-identical to the in-package one; it is rewritten only when the package changes
- **AND** when the package has no `icon.ico` the window still opens and the identity is still the app's own — no icon is handed over, and the log reads one fallback line

#### Scenario: SH-035 the taskbar-pinned button opens the right app
- **WHEN** an app window's relaunch action handed to the shell is inspected
- **THEN** the command line is '"<executable>" "<absolute archive path>"' with both segments quoted; when running unpacked an extra runtime-directory segment sits between them
- **AND** the relaunch display name is the app name from the manifest, handed to the shell paired with the command line (giving only one means the other is ignored too)

### Requirement: size comes from the manifest; position and size are never remembered
Remembering window state buys "it opens in the same spot next time" at the cost
of manifest changes not taking effect and a window landing off-screen after a
monitor change (reachable from the taskbar, invisible to the person). That
trade is not worth it: size comes from the manifest (SH-015 and
`src/apps/specs/app-model.md` AP-012), and the system places the position each time.

#### Scenario: SH-015 an app whose manifest states a size opens at exactly that size
- **WHEN** an app's manifest states `defaultWidth: 980` and `defaultHeight: 660`
- **THEN** the window opens at 980×660, not the runtime default 1100×740
- **AND** stating only `defaultWidth: 1280` opens at 1280×740 (height follows the runtime); stating neither follows the runtime on both

#### Scenario: SH-016 a hand-resized width does not carry into the next launch
- **WHEN** an app's manifest states `defaultWidth: 600` and the user last stretched that window to 1125 wide
- **THEN** the next open is still 600 wide: changing the manifest value takes effect at once, with no stored memory to delete first

#### Scenario: SH-018 close and reopen, and the system places the window anew
- **WHEN** an app window is dragged to a screen corner, closed, and the same package is run again
- **THEN** the system places the window — it does not return to that corner: nothing in its settings records that app's window state
- **AND** quitting and restarting the whole runtime is the same: there is no "where it opened last time"

#### Scenario: SH-019 an app can hand "what it is showing" to the title-bar middle
- **WHEN** the app calls `window.setTitle('第一推动·畅销经典')`
- **THEN** that line is readable in the title-bar middle (over-length text ends in an ellipsis without squeezing either end), and the taskbar side reads "Reader · 第一推动·畅销经典"
- **AND** passing `null` retracts it: the middle goes empty and the taskbar reads the app name alone

### Requirement: in an app window the runtime adds exactly three things
The title bar, the content-area padding, and the theme variables. Everything else is the app's own business.
The title bar is the one of the three an app may take over whole (SH-037); taking it over leaves the other
two standing, and there is no shape where the host keeps the strip and an app repaints it.

#### Scenario: SH-011 the app window's title bar reads only the app name
- **WHEN** the vcp window is opened
- **THEN** the title-bar left shows only the app name "vcp" and its own icon; the fallback brand name "airship" is not readable and that slash is absent
- **AND** every button on the title bar has an accessible name (theme / minimize / maximize or restore / close)

#### Scenario: SH-012 whether padding is applied is decided by the manifest
- **WHEN** an app with `flush: true` and one without are mounted respectively
- **THEN** the former's content area carries `app-window__body--flush` and the runtime adds no padding
- **AND** the latter gets padding and scrolling from the runtime

#### Scenario: SH-013 while the app UI is still on its way, a placeholder is readable
- **WHEN** the app's own UI has not arrived yet (it lazy-loads another layer internally)
- **THEN** the content area shows a spinner placeholder, not a blank stretch

#### Scenario: SH-014 forcing open an unregistered app reads the main process's one sentence
- **WHEN** someone requests opening an app id absent from the active package table
- **THEN** "No such registered app: <id>" is readable, with no Electron internal wording showing
- **AND** the main process says this sentence — the renderer no longer composes its own

#### Scenario: SH-036 an app can put its own controls into the title bar's band
- **WHEN** an app renders controls through the SDK's title-bar slot
- **THEN** those controls are readable in the title bar between the app name and the middle text, each with its accessible name
- **AND** the `setTitle` middle keeps its own lane: an app using both shows both (SH-019 stands unchanged)
- **AND** an app that injects nothing leaves the title bar exactly as SH-011 describes, still draggable end to end

#### Scenario: SH-037 an app can take the whole title bar over
- **WHEN** an app mounts asking the host to leave the strip to it (`customTitlebar`)
- **THEN** nothing of the host title bar is on screen: no brand, no slot band, no middle text lane, and the app's own bar holds the window's height
- **AND** the app's bar drives the window all the same: minimize, maximize or restore and close each read with an accessible name and reach the runtime
- **AND** the other two host pieces stand: the spacing tier follows the manifest, and the document still carries the effective light/dark

<!--
  SH-001~005 and SH-020~029 deleted 2026-11-19: the launcher family retired
  (grid, settings screen, drop-to-install feedback, uninstall management);
  the runtime has no UI of its own. The focus decision is pinned on by SH-033;
  "that screen with an empty list" lost its subject. Numbers are not reused or renumbered.
  SH-006 deleted 2026-11-27: the runtime no longer runs external programs on
  anyone's behalf; the discipline of "closing a window also reaps its child
  processes" is taken over whole by BE-011 (closing the app window also reaps
  its backend) — the backend process is where apps run external commands.
-->
