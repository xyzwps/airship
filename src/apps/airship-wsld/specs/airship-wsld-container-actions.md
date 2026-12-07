# airship-wsld-container-actions

## Purpose
The four actions on a single container: start / stop / restart / delete. The row carries only a
"Start" button; the other three live in the detail header once something is selected. How the
containers are listed and what the detail looks like lives in `airship-wsld-containers.md` (CL);
the error-text cleaning rules are already fixed there — referenced here, not repeated.

### Requirement: four buttons map one-to-one onto `wslc` subcommands, by ID not by name
Start / stop / restart / delete are exactly `start` / `stop` / `restart` / `remove`; the argument
is the container ID plus the verb itself, no other options; removing a running container needs
`-f` (observed: without it the engine refuses).

#### Scenario: CA-001 start sends only `start <ID>`
- **WHEN** "Start" is pressed on a row or in the detail header
- **THEN** the wslc side receives exactly the command line `start <container ID>`, and nothing else
- **AND** no confirmation appears — the press sends directly

#### Scenario: CA-002 stop sends only `stop <ID>`
- **WHEN** "Stop" is confirmed in the dialog
- **THEN** the wslc command line is `stop <container ID>` — no force kill, no timeout parameters, no second process

#### Scenario: CA-003 restart sends only `restart <ID>`
- **WHEN** "Restart" is confirmed in the dialog
- **THEN** the wslc command line is `restart <container ID>`

#### Scenario: CA-004 deleting a stopped container sends `remove <ID>`
- **WHEN** the container is stopped and "Delete" is confirmed in the dialog
- **THEN** the wslc command line is `remove <container ID>`, without `-f`

#### Scenario: CA-005 deleting a running container sends `remove -f <ID>`
- **WHEN** the container is running and "Delete" is confirmed in the dialog
- **THEN** the wslc command line is `remove -f <container ID>`

#### Scenario: CA-006 the ID is used, never the name
- **WHEN** any of the above commands is issued
- **THEN** the container argument in the command line is always the container ID, not the friendlier name shown in the UI
- **AND** when a row has no name at all (ID only), actions proceed unchanged — still sending that ID

### Requirement: no usable ID means not one step is taken
When the container identifier is empty or whitespace only, none of the four actions may spawn a process.

#### Scenario: CA-007 an empty ID sends no command
- **WHEN** "Start" is pressed on a container row that has no ID
- **THEN** the wslc side receives no command at all — not even a process is spawned
- **AND** the UI stays put without crashing and reads "Container ID must not be empty."

### Requirement: globally one action in flight at a time
At any instant the whole page allows exactly one lifecycle operation; a second trigger is ignored
outright — no queueing, no stacking. While an action is in flight the list is not read, so the UI
is never transfused mid-operation.

#### Scenario: CA-008 while an operation runs, every action button is unpressable
- **WHEN** a start / stop / restart / delete operation is in progress
- **THEN** every row's "Start", all four detail-header buttons, and the refresh button are all disabled
- **AND** the row that started the operation spins a busy indicator at the same time
- **AND** no other row spins, and while nothing is in flight no row spins

#### Scenario: CA-009 a second trigger is swallowed; wslc hears one command
- **WHEN** a second button (or the same one, mashed) is pressed before the first operation ends
- **THEN** the second trigger produces no wslc call whatsoever, and the UI reports no error
- **AND** once the first operation ends, the buttons all return to enabled

#### Scenario: CA-010 no `wslc list` during an operation
- **WHEN** the user clicks refresh while an operation is in progress
- **THEN** not one `list -a --format json` is sent in the meantime — wslc hears only that operation command
- **AND** after the operation ends (success or failure alike) the list can be refreshed as usual

### Requirement: success triggers one refresh; failure stands its ground
These four commands are silent on success (exit code 0, no output) and fail with stderr + non-zero;
the UI follows exactly this division.

#### Scenario: CA-011 action succeeds → one extra list read, state follows
- **WHEN** an operation ends with exit code 0
- **THEN** the UI sends exactly one extra `list -a --format json`, updating the list and the "Last refreshed" moment
- **AND** the new state appears on the row and the detail header in the same pass: "Running" after start, "Stopped" after stop

#### Scenario: CA-012 delete succeeds → the row vanishes and the detail retracts
- **WHEN** the delete operation succeeds
- **THEN** after the refresh this container is gone from the list
- **AND** the right pane returns to its guiding sentence (see CL-013)

#### Scenario: CA-013 action fails → no extra read, stale data stays
- **WHEN** an operation fails with a non-zero exit code
- **THEN** the UI sends no extra `list`; the list keeps the shape of the last successful read
- **AND** the error bar shows the cleaned-up text (boilerplate removed, see CL-024)

#### Scenario: CA-014 an engine refusal says who refused
- **WHEN** a delete is refused by the engine and stderr holds an error description plus an `错误代码:` line
- **THEN** the error bar reads that description and the error-code line, joined into one sentence
- **AND** the "file an issue if unexpected" boilerplate does not appear

### Requirement: button enablement is only an experience tweak
Redundant start/stop calls on the matching state return exit code 0, and restart simply starts a
stopped container — the enablement rules are not a correctness precondition.

#### Scenario: CA-015 a running container's "Start" is unpressable
- **WHEN** the selected container is running
- **THEN** the header's "Start" is disabled while "Stop" is pressable

#### Scenario: CA-016 a stopped container's "Stop" is unpressable
- **WHEN** the selected container is stopped
- **THEN** the header's "Stop" is disabled while the row's "Start" is pressable

#### Scenario: CA-017 "Restart" and "Delete" are always pressable
- **WHEN** a container is selected in any state
- **THEN** both "Restart" and "Delete" are pressable; pressing "Restart" on a stopped container simply starts it

### Requirement: anything that interrupts what runs inside asks first
Stop / restart / delete are all dangerous actions and each asks one question before acting;
"Start" interrupts nothing and still runs on a single press.

#### Scenario: CA-018 clicking delete asks first (stopped-container wording)
- **WHEN** "Delete" is clicked on a stopped container
- **THEN** the question reads "Delete container <name>? This action cannot be undone."
- **AND** answering "Cancel" means wslc receives no command at all, with list and detail untouched

#### Scenario: CA-019 a running container adds one more danger line
- **WHEN** "Delete" is clicked on a running container
- **THEN** besides the sentence above, the question carries one more line: "This container is running; it will be force-stopped and deleted (wslc remove -f)."
- **AND** the wording is decided by the running state at the moment of the click

#### Scenario: CA-020 clicking "Stop" asks first
- **WHEN** "Stop" is clicked on a running container
- **THEN** the question reads "Stop container <name>? The processes running inside will be terminated (wslc stop)."
- **AND** `stop <container ID>` is sent only after answering "Stop"

#### Scenario: CA-021 clicking "Restart" asks first
- **WHEN** "Restart" is clicked on a container of any state
- **THEN** the question reads "Restart container <name>? Processes inside the container will be interrupted during the restart (wslc restart)."
- **AND** `restart <container ID>` is sent only after answering "Restart"

#### Scenario: CA-022 answering "Cancel" does nothing at all
- **WHEN** any of these questions is answered "Cancel"
- **THEN** the wslc side receives no command, and the selected row and detail never changed from start to finish
- **AND** the buttons are unaffected — the next action can be initiated as usual

### Requirement: rows are reused by ID, not rebuilt each time
A refresh reuses the same row per container ID and only swaps the data — the row's busy state and
buttons must survive a refresh.

#### Scenario: CA-023 a refresh rebuilds no row and flickers no button
- **WHEN** a container exists both before and after a list refresh
- **THEN** that row is still the same UI element: it does not vanish, is not rebuilt, and its busy spinner never blinks out
- **AND** when the state changed, only the badge and the state text swap along

### Requirement: the UI offers exactly these four actions
There is no force-kill button and no multi-container batch — the UI should not let anyone find such an entry.

#### Scenario: CA-024 no force-kill, no batch anywhere
- **WHEN** the container rows and the detail header are searched top to bottom
- **THEN** no button or menu item bearing "kill" / 强杀 wording reads on screen
- **AND** nowhere can multiple rows be checked for batch work: every operation applies to one container at a time
