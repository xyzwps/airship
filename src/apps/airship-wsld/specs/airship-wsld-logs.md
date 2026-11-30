# airship-wsld-logs

## Purpose
The "Logs" tab of the container detail: two reading modes (view logs / live logs), each with its own command, validation, on-screen cadence, and session wrap-up.
"Reading history" and "watching new lines" are different jobs; the UI gives each its own command and its own text buffer.
Start/stop actions live in `airship-wsld-container-actions.md` (CA); error-message cleaning lives in `airship-wsld-containers.md` (CL).

### Requirement: Each reading mode builds its own command — never mixed
One-shot reads assemble as `logs [-t] [-n <lines>] <container>`; live follows assemble as `logs -f [-t] --since <unix-seconds> <container>`.
The argument order is fixed, and the live form never carries `-n` (measured: `-f` without `--since` dumps the entire history first, which is not "live").

#### Scenario: WL-001 "View logs" builds a one-shot command
- **WHEN** "Show timestamps" is ticked and "Last 500 lines" is selected, then "View logs" is pressed
- **THEN** wslc receives `logs -t -n 500 <container>`, written in exactly that order
- **AND** the command contains no `-f`; this run ends when the process ends

#### Scenario: WL-002 Selecting "All" emits no `-n`
- **WHEN** the Lines select is set to "All" and "View logs" is pressed
- **THEN** the command received is `logs <container>`, carrying no line-count flag at all
- **AND** whatever history exists is delivered in full

#### Scenario: WL-003 "Live logs" builds a follow command with a start point
- **WHEN** "Show timestamps" is ticked and "Live logs" is pressed
- **THEN** the command received is `logs -f -t --since <unix seconds of the moment of the press> <container>`
- **AND** the command contains no `-n`

#### Scenario: WL-004 Without the timestamp tick, neither command carries `-t`
- **WHEN** "Show timestamps" is unticked and both reading modes are triggered
- **THEN** "View logs" sends the read without `-t`, and "Live logs" sends the follow without `-t` too

#### Scenario: WL-029 No start point, no live
- **WHEN** a live request arrives without a positive start moment
- **THEN** no process is spawned at all, and the UI never shows a "live" feed that is actually replaying history
- **AND** the notice area reads Live logs need a start point, otherwise the whole history would be dumped.

### Requirement: Validate the inputs before any command leaves
The container reference must not be empty; the view-mode line count must stay in range; live must have a start point.
Illegal input is stopped before a process spawns — otherwise all you get back is wslc's eight lines of worthless usage noise (exit code 1).

#### Scenario: WL-005 An empty container reference starts no process
- **WHEN** either reading mode is triggered while no usable container reference is in hand
- **THEN** wslc receives not a single command — no process is even spawned
- **AND** the notice area reads "Container reference must not be empty." and the UI stays intact

#### Scenario: WL-006 Out-of-range line counts are never sent to wslc
- **WHEN** a read asks for a negative or above-cap integer line count
- **THEN** wslc receives no command at all
- **AND** the notice area reads "Log line count must be an integer between 0 (meaning all) and 100000." instead of wslc's usage output

#### Scenario: WL-007 The line count can only be picked from fixed tiers
- **WHEN** the "Lines" select is opened
- **THEN** only Last 100 / 200 / 500 / 1000 / 2000 lines and "All" can be chosen
- **AND** whichever tier is picked, the `-n` sent carries exactly that number; there is no place in the UI to type an out-of-range number

### Requirement: Log text enters the UI line by line
Log text enters the UI line by line into a read-only area: blank lines in the middle are part of the log, and an over-long line is truncated for display only, never in storage.

#### Scenario: WL-008 Blank lines in the middle stay as they are
- **WHEN** the log read back contains blank lines and a trailing empty tail produced by a final newline
- **THEN** each blank line still occupies one display row — it is not erased for "having no text"
- **AND** the trailing empty tail is not counted as a line, so the footer's "N lines" does not inflate

#### Scenario: WL-009 An over-long line is truncated with a visible note
- **WHEN** a line exceeds the display width cap
- **THEN** only the leading portion is shown, ending with the readable suffix "… (this line is too long, display truncated)"

### Requirement: The line head is touched only when `-t` was asked for
Only when this request carried `-t` may the leading UTC timestamp be rewritten to local time; otherwise not one character of the line changes.

#### Scenario: WL-010 Timestamps become local hh:mm:ss
- **WHEN** "Show timestamps" was ticked and the line wslc returned starts with a UTC timestamp
- **THEN** the line head is replaced with the local `hh:mm:ss.mmm` form and the rest of the line follows verbatim
- **AND** nothing else in the line is touched

#### Scenario: WL-011 Unparseable lines stand there untouched
- **WHEN** timestamps are on but a line's head is not a recognizable timestamp format
- **THEN** that line displays exactly as it arrived — never rewritten, never swallowed

### Requirement: Live output reaches the screen line by line
Live output reaches the screen line by line and is never buffered until the process ends; a line is not shown until it is complete, and appears the moment it is.

#### Scenario: WL-012 Live lines grow one by one
- **WHEN** a live session is running and output arrives chunk by chunk (the last chunk stopping mid-line)
- **THEN** the complete lines appear in the text area one at a time, not pasted in bulk when the process ends
- **AND** the half line holds no place — it becomes a line only once completed

#### Scenario: WL-013 The status footer tracks the new lines
- **WHEN** a live session trickles out only one or two lines over a long stretch
- **THEN** the footer's "N lines · last loaded hh:mm:ss" keeps its count and moment advancing with each new line

### Requirement: Only the most recent 2000 lines stay visible, and the dropped count is spoken aloud
A live follow running overnight must not eat all the memory; the footer states how many lines were pushed out.

#### Scenario: WL-014 Past two thousand lines, the oldest are dropped
- **WHEN** the lines shown exceed the 2000-line cap
- **THEN** the screen always keeps the most recent 2000 lines; the oldest batch is evicted
- **AND** the footer reads "· dropped the oldest N lines", where N is the cumulative dropped count

### Requirement: Empty logs are normal, not an error
Measured: a container that has exited or never started returns exit code 0 with empty output from `logs`; the UI says "no content", never misreports it as a failure.

#### Scenario: WL-015 Empty output shows the "no output" sentence
- **WHEN** a stopped (or never-started) container is read and 0 lines come back
- **THEN** the notice area reads "This container has no output so far."
- **AND** no error bar appears — exit code 0 means it genuinely has nothing to say

### Requirement: Errors go to the notice area, never into the log text area
When a read fails (non-zero exit), one cleaned sentence is written below the log area; the text buffer stays unpolluted.

#### Scenario: WL-016 A failed read gives plain words, not half a log
- **WHEN** a read fails with a non-zero exit code (stderr carrying an error description, `错误代码:`, and the boilerplate sentence)
- **THEN** the notice area reads the cleaned single sentence, without the "如果此错误是意外错误" boilerplate block
- **AND** the text area keeps its pre-failure content — the error text is never pasted in as log lines

### Requirement: One log process at a time
Both reading modes share one latch: while a read runs, every log entry point is swallowed — two processes must not fight over one container.

#### Scenario: WL-017 While a read runs, all log buttons freeze
- **WHEN** a log read (view or live) is in progress
- **THEN** neither "View logs" nor "Live logs" responds to a second click, and the Lines select and the timestamp checkbox are both disabled
- **AND** wslc never sees a second `logs` process contending for the same container

### Requirement: Only a running container can go live
"Live logs" must be greyed out for a stopped container, with the reason in the hover hint; to dig up old logs use "View logs".

#### Scenario: WL-018 A stopped container cannot start live logs
- **WHEN** a stopped container is selected and the view sits on the "Container logs" tab
- **THEN** "Live logs" is disabled and its hover hint reads: The container is not running, so live logs are unavailable; use "View logs" for the history.
- **AND** "View logs" is not restricted by this rule — a stopped container can still be paged through

#### Scenario: WL-019 Live availability tracks the running state
- **WHEN** an action moves the current container from running to stopped
- **THEN** "Live logs" becomes disabled and its hover hint changes its wording accordingly
- **AND** a running live session wraps up in place and the notice area reads "Live logs stopped."

### Requirement: A new live round starts from a blank screen; stopping it keeps every line already shown
"From now on" must not mix in the previous round's history; when you stop, what the eye already saw stays.

#### Scenario: WL-020 The screen is wiped clean before live starts
- **WHEN** a batch of history was just read via "View logs" and then "Live logs" is pressed
- **THEN** the text area first clears to blank — not one line from the previous read remains
- **AND** the screen grows only from the new lines that arrive after the press

#### Scenario: WL-021 "Stop live" stops the feed without clearing it
- **WHEN** a live session is running and "Stop live" is pressed
- **THEN** all lines already displayed stay, and the notice area reads "Live logs stopped."
- **AND** after the stop, the wslc-side follow process is terminated (it receives a SIGKILL exit)

### Requirement: A live session ending must report by case
When the container stops, wslc exits quietly without a single "the container has ended" line — the UI has to say it on wslc's behalf.

#### Scenario: WL-022 Live ends naturally → say it probably means the container stopped
- **WHEN** the user never pressed "Stop live", the follow reaches its end (exit code 0), and new lines did arrive meanwhile
- **THEN** the notice area reads "Live logs ended (the container has probably stopped)."
- **AND** the lines already on screen stay in the text area

#### Scenario: WL-023 Not a single line arrived the whole way
- **WHEN** a live session ends without receiving any new line meanwhile
- **THEN** the notice area reads "Live logs ended; no new lines arrived."

#### Scenario: WL-024 A read failure inside a live session
- **WHEN** a live session ends because wslc exited non-zero
- **THEN** the notice area switches back to the cleaned error text, not the "probably stopped" sentence

### Requirement: Switching containers or tabs: each log session stays in its own lane
The log buffer belongs to "this container, this session"; cross-contamination is worse than seeing less.

#### Scenario: WL-025 Switching containers packs up the old session at once
- **WHEN** a live session runs on the old container and another container is clicked in the list
- **THEN** the old container's live session is terminated; its lines, state, and drop count are all cleared, and the new container's log area is blank
- **AND** whether "Live logs" is enabled is re-decided from the new container's running state

#### Scenario: WL-026 Tabbing to "Basic info" only stops live, never clears the screen
- **WHEN** a live session is running (or already stopped), the user switches to the "Basic info and runtime state" tab and back to "Container logs"
- **THEN** the running live session stops, but the displayed lines remain — coming back lands in the same place
- **AND** switching between the two tabs spawns no extra `logs` process

### Requirement: Auto-scroll to bottom is on by default; turning it off does not block new lines
Whether new lines drag the view downward is the user's call; off does not mean "not received".

#### Scenario: WL-027 Auto-scroll is on by default
- **WHEN** the "Container logs" tab is entered with nothing touched
- **THEN** "Auto-scroll to bottom" is in the checked state

#### Scenario: WL-028 With auto-scroll off, new lines still enter the buffer
- **WHEN** "Auto-scroll to bottom" is unticked while a live session keeps running
- **THEN** new lines still land in the text area and the footer's line count still climbs
