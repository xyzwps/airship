# airship-wsld-containers

## Purpose
The column of containers on the left of wsld's "Containers" page, and the detail pane on the right
after a row is clicked. A row only answers "which container is this"; its full fields live in this
book. The action buttons on the row and their mutual exclusion live in
`airship-wsld-container-actions.md` (CA); the "Logs" side lives in `airship-wsld-logs.md` (WL).
Data comes only from `wslc list -a --format json` (every container on this machine, stopped ones included).

### Requirement: open the page and this machine's containers appear
One read at startup, no click required; a row keeps only identifying information (name, the ports
mapped onto this machine, plus one status dot). Image, command, networks, creation time, and ID all
move into the detail — leaving them in the row would only stretch the left column.

#### Scenario: CL-001 opening the app performs one automatic read
- **WHEN** wslc is installed, wsld is opened and rests on the "Containers" page
- **THEN** the wslc side receives exactly one command: `list -a --format json`
- **AND** with no clicks at all this machine's containers are listed one by one, matching what `wslc list -a` shows

#### Scenario: CL-002 a row reports only the name and the ports mapped onto this machine
- **WHEN** resting on the "Containers" page and looking at any row
- **THEN** the row reads the container name and the ports mapped onto this machine; with no mapping at all the cell reads "—"
- **AND** the row does not read state text, image, command, networks, creation time, or container ID
- **AND** whether it runs is told by the leading status dot; its color is not spelled out in the text

#### Scenario: CL-003 running ones sort first, and by name within each tier
- **WHEN** this machine has both running and stopped containers
- **THEN** the running rows sit ahead of the stopped rows
- **AND** within one tier the order is by name, case-insensitive

#### Scenario: CL-004 this machine has not one container
- **WHEN** wslc answers with empty text (no container exists)
- **THEN** "No containers on this machine yet" reads on screen, and no error bar appears
- **AND** the summary reads "0 containers · 0 running"

#### Scenario: CL-005 the summary reports machine-wide numbers
- **WHEN** the machine has N containers with M running, while the search box holds a word
- **THEN** the top reads "N containers · M running"
- **AND** these two numbers never follow the search term

#### Scenario: CL-006 the most recent refresh is visible
- **WHEN** the list has just refreshed successfully
- **THEN** the "Last refreshed" moment reads on screen, precise to the second
- **AND** if no refresh on this screen has ever succeeded, that spot reads "Not refreshed yet"

#### Scenario: CL-029 the ports cell reports the machine-side numbers
- **WHEN** a container's mapping reads `127.0.0.1:9000->9000/tcp, 127.0.0.1:9001->9001/tcp`
- **THEN** the row reads `9000, 9001`, and neither the container-side numbers nor the protocol appear
- **AND** when the container is stopped, `Ports` reports empty, yet the label metadata still records the mapping, the row still reads those local ports

### Requirement: the list keeps up via the refresh button
This page does not poll by itself: every read spawns a wslc process that walks to the engine.
The toolbar keeps one refresh button; a successful action triggers an extra automatic refresh (see CA).

#### Scenario: CL-007 clicking refresh sends only that command
- **WHEN** the refresh button ("Refresh container list (wslc list -a)") is clicked
- **THEN** the wslc side newly receives exactly one `list -a --format json`, nothing else
- **AND** the "Last refreshed" moment moves forward along with it

#### Scenario: CL-008 an unfinished read does not stack another
- **WHEN** "refresh" is clicked again while an earlier read is still running
- **THEN** this round is skipped outright; the wslc side never holds two `list` calls at once
- **AND** the UI does not flicker — the rows stay the same rows

### Requirement: finding a container never needs paging
Search picks only among data already read back; it never spawns a process.

#### Scenario: CL-009 typing filters immediately
- **WHEN** any substring of a container's name, image name, or ID is typed into the search box
- **THEN** the list instantly keeps only the matching rows
- **AND** matching is case-insensitive and not anchored to the start

#### Scenario: CL-010 filtering never disturbs wslc
- **WHEN** a search term is typed and then deleted again
- **THEN** the wslc side receives not one extra command

#### Scenario: CL-011 nothing matches
- **WHEN** the search term filters out every row
- **THEN** "No matching containers" reads on screen, and no error bar appears

#### Scenario: CL-012 clearing the search term returns everything
- **WHEN** the search box is emptied
- **THEN** the list returns to all containers, still ordered with running ones first

### Requirement: a clicked row is its detail
With no row selected the right side offers only one guiding sentence; after selection the title,
state, and action buttons appear at once. The detail has only the "detail" and "logs" panes —
nothing can be created or closed.

#### Scenario: CL-013 with no container selected the right side holds one guiding sentence
- **WHEN** the "Containers" page is entered and no row has been clicked
- **THEN** the right side reads "Select a container on the left to see its details"
- **AND** that side reads no field names at all, and no action buttons

#### Scenario: CL-014 clicking a row puts up the title and state
- **WHEN** any row on the left is clicked
- **THEN** the right header reads that container's name and a "Running/Stopped" badge
- **AND** the header reads the four buttons start / stop / restart / delete

#### Scenario: CL-015 switching rows switches the detail immediately
- **WHEN** another row is selected
- **THEN** the whole right side becomes the newly selected container's content, keeping no name or field value from the previous one

#### Scenario: CL-016 the detail splits into these sections
- **WHEN** a container is selected and the pane rests on "detail"
- **THEN** top to bottom the section titles "Basic info" "Runtime state" "Networking" "Labels" read on screen
- **AND** Basic info holds the six fields ID, Image, Command, Created, Platform, Size

#### Scenario: CL-017 fields without a value show as dashes
- **WHEN** a container has no port mapping, no networks, no size, and no health check
- **THEN** those values read "—" rather than sitting empty and making the UI look broken

#### Scenario: CL-018 the selected container was deleted elsewhere
- **WHEN** the detail of a container is open and, after a refresh, it no longer exists on this machine
- **THEN** the right side reads "Container not found; it may have been deleted." and the UI does not crash
- **AND** the row is gone from the left list

### Requirement: that long label string splits apart
wslc reports labels as one comma-joined string, and values themselves may contain commas (the
`com.microsoft.wsl.container.metadata` JSON blob does). The detail lays them out "key on one line, value on the next".

#### Scenario: CL-019 one label takes two lines
- **WHEN** a container carries labels shaped like `com.example.a=1,com.example.b=2`
- **THEN** in the "Labels" section each label occupies one pair: the key line first, the value line right after
- **AND** the pairs stay distinguishable, never crushed into one line

#### Scenario: CL-020 commas or braces inside a value do not split the row
- **WHEN** a label's value contains braces and commas inside them
- **THEN** the value still lands whole on its own line, never cut in the middle

#### Scenario: CL-021 with no labels at all, a dash
- **WHEN** the selected container has no labels
- **THEN** the "Labels" section reads one "—", not a blank patch

### Requirement: whatever wslc says, the UI says it in human words
wslc's output has more than one shape (one object per line / a JSON array / an indented block / a
single object); errors always land on stderr with that "file an issue if unexpected" boilerplate
at the end. Every shape must parse, and the boilerplate must be filtered out.

#### Scenario: CL-022 any layout reads out the same rows
- **WHEN** the same set of containers is laid out as one object per line, a JSON array, an indented JSON block, or a single object
- **THEN** the containers the UI lists are exactly the same — none extra, none missing — with no field lost

#### Scenario: CL-023 an unreadable line names itself
- **WHEN** one line of wslc's output is not valid container JSON
- **THEN** the error bar reads which line it was, plus that line's source snippet
- **AND** it names the failure as "container" data gone wrong (as in "wslc output line 2 is not valid container JSON"), not a vague "parse failed"

#### Scenario: CL-024 the error bar drops the boilerplate
- **WHEN** `wslc list` fails with a non-zero exit code and stderr holds the error description, an `错误代码:` line, and the "如果此错误是意外错误…" boilerplate
- **THEN** the error bar reads the error description and the `错误代码:` line
- **AND** the boilerplate sentence does not appear

#### Scenario: CL-025 an empty stderr still gets a sentence
- **WHEN** `wslc list` exits non-zero with not one character on stderr
- **THEN** the error bar reads "wslc command failed.", never an empty line

#### Scenario: CL-026 a failed read keeps the already-visible list
- **WHEN** the previous refresh succeeded and this one fails
- **THEN** the list still shows the previous rows, with no content cleared
- **AND** the error bar appears alongside, and disappears on the next successful refresh

#### Scenario: CL-027 without wslc on this machine, tell the user what to do
- **WHEN** wslc.exe cannot be located on this machine and wsld is opened
- **THEN** the UI reads one human sentence: install and enable WSL 3, or set the AIRSHIP_WSLC_PATH environment variable to the full path of wslc.exe ("wslc is not available on this machine: install and enable WSL 3 (it ships wslc.exe), or set the AIRSHIP_WSLC_PATH environment variable to its full path.")
- **AND** the app neither crashes nor dialogs; the tabs and the rest behave normally, and the wslc side receives no command at all

#### Scenario: CL-028 action buttons and tabs are icons, yet every one says what it does
- **WHEN** the mouse hovers over the refresh button, the inline start button, the four detail buttons, and the two detail/logs tab buttons, or a screen reader inspects them
- **THEN** both the tooltip and the accessible name state the action and the command (e.g. "Restart container (wslc restart)", "Container logs")
- **AND** no button on the page is icon-only with nothing on hover; the delete button uses the danger tone, and the selected tab draws its underline

### Requirement: the interface speaks Simplified Chinese when asked
All of wsld's own words live in one en/zh dictionary; the title bar's tab band carries a settings
entry at its right end, and the language switcher lives inside that settings view, its choice
remembered in this
app's settings. wslc's own words are not wsld's copy: they stand on screen verbatim under either
language.

#### Scenario: CL-030 switching to Chinese turns the main interface Chinese
- **WHEN** on the Containers page of a machine with no containers the user opens "Settings" and picks Chinese in the "Language" selector
- **THEN** the empty list reads "这台机器上还没有容器", the summary reads "0 个容器 · 0 个运行中", and the refresh hint reads "上次刷新 …" (before any successful read: "尚未刷新")
- **AND** the tabs read 容器 / 镜像 / wslc run — the third names the command, so it stays literal under either language

#### Scenario: CL-031 a sentence already on screen re-paints after the switch
- **WHEN** "No matching containers" is on screen and the user switches to Chinese without any other action
- **THEN** the same sentence now reads "没有匹配的容器"
- **AND** no new wslc command was issued for the switch

#### Scenario: CL-032 wslc's own words survive the switch verbatim
- **WHEN** a failed `wslc list` shows its raw stderr on the error bar and the user then switches to Chinese
- **THEN** wslc's error description and its `错误代码：` line stay character for character as wslc wrote them
- **AND** the boilerplate sentence is still not shown (CL-024 holds under either language)

#### Scenario: CL-033 the language choice is remembered
- **WHEN** the app was closed with Chinese picked and a fresh window opens
- **THEN** the fresh window paints Chinese from the start: the container tab reads 容器 and the empty list reads "这台机器上还没有容器"
- **AND** the choice lives in this app's own settings, not in any shared global

### Requirement: settings is one in-app view, not a second window
The title bar's tab band carries the "Settings" entry at its right end; the view holds the language switcher, the
theme choice (its three names come from the SDK's shared vocabulary and follow the language on screen,
LA-009), this app's version, and one button back. Opening and
closing it never disturbs the page underneath.

#### Scenario: CL-034 the settings button opens a view with language, theme and version lines
- **WHEN** the "Settings" button at the right end of the title bar's tab band is clicked
- **THEN** the view reads a "Language" line, a "Theme" line and a version line; under Chinese the same lines read 语言, 主题 and a line starting with 版本
- **AND** clicking "Back" returns to the page that was open, its selection and content untouched

#### Scenario: CL-035 the version line reads this app's own version
- **WHEN** the settings view is open
- **THEN** the version line reads "Version " followed by this app's package version — the same number its installer ships, never a hand-copied one

#### Scenario: CL-036 choosing Dark keeps the window dark across relaunch
- **WHEN** the user picks "Dark" in the settings view's "Theme" selector and later opens a fresh window
- **THEN** the window paints dark at once and a relaunch opens dark without another click
- **AND** the choice lives in this app's own settings, not in any shared global

#### Scenario: CL-037 the tabs work from the settings view too
- **WHEN** the settings view is open and the user clicks a tab — the page already open included
- **THEN** the settings view is gone and that page reads on screen, its selection and running actions untouched
- **AND** clicking the "Settings" entry again closes the view back to the page that was open
