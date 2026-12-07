# airship-wsld-run

## Purpose
The `wslc run` page of wsld: the common `wslc run` options spread out into fillable boxes and tickable checks, with a command on the right that grows as you type;
"Copy" takes it to a terminal, "Run here" starts the container directly, and "Paste & edit" reads an existing command back for further editing.
This booklet locks this screen: one command from one source, the validation gate, read-back, and the run history. Tab presentation and what the other pages do without wslc
belong to `airship-wsld-containers.md` (CL); what happens after a container is up belongs to `airship-wsld-containers.md` and `airship-wsld-container-actions.md` (CA).
Measured wslc behavior and deliberate trade-offs are written up in the original wslc-desktop project's `docs/notes/run-command.md`.

### Requirement: The command grows as you type, and "Copy" ships exactly what "Run here" runs
The one shown on screen, the one written to the clipboard, and the one handed to `wslc` are the same command; the assembly order is fixed,
so however messily the form is filled, the command's shape stays constant — easy to eyeball and to diff.

#### Scenario: RB-001 The command exists before you touch anything
- **WHEN** the page is entered for the first time with no field touched
- **THEN** the "Generated command" area reads `wslc run -d`
- **AND** of all the checkboxes on the page, only "Run in background (-d)" is ticked by default

#### Scenario: RB-002 Each field you edit moves exactly its own segment
- **WHEN** an image is filled in, then "Run in background (-d)" is unticked, then `web` is typed into "Container name (--name)"
- **THEN** `-d` disappears from the command and `--name web` appears
- **AND** no "generate" button is ever needed — every edit lands immediately

#### Scenario: RB-003 The shown command and the one handed to wslc match segment for segment
- **WHEN** the form is filled, "Copy" is pressed, then "Run here" executes the very same one
- **THEN** the arguments actually handed to `wslc` are token-for-token identical to the on-screen command
- **AND** the clipboard receives this same command too — there is no "preview one, run another" double face

#### Scenario: RB-004 Filling order does not change the command's shape
- **WHEN** the same batch of values is entered once ports-and-mounts-first and once image-and-name-first
- **THEN** the two generated commands are byte-identical

#### Scenario: RB-005 The fixed order can be checked against one sample
- **WHEN** filled with: run in background, `--rm`, pull policy always, name web, workdir `/srv`, user `1000:1000`, variable `TZ=Asia/Shanghai`, port row `18080:80/udp`, mount row data→/app ticked read-only, extra args `--dns 8.8.8.8`, image docker.1ms.run/library/nginx, command nginx
- **THEN** the command reads verbatim `wslc run -d --rm --pull always --name web -w /srv -u 1000:1000 -e TZ=Asia/Shanghai -p 18080:80/udp -v data:/app:ro --dns 8.8.8.8 docker.1ms.run/library/nginx nginx`
- **AND** the order is always: switches (-d -i -t --rm -P) → `--pull --name -h --network --cpus -m --shm-size -w -u` → `-e`/`--env-file`/`-l` → `-p` → `--entrypoint` → `--tmpfs`/`-v` → health check → extra args → image → command → arguments

### Requirement: Left blank, never emitted
Apart from "run in background" being ticked by default: a blank field emits no option at all; a row added but left unfilled counts as nonexistent —
no empty `-p`/`-v`/`-e` fragments are ever left behind.

#### Scenario: RB-006 Blank value fields emit no options
- **WHEN** only the image is filled, leaving container name, hostname, network, CPU count, memory limit, workdir, and user all blank
- **THEN** the command is `wslc run -d <image>`, with none of `--name`, `-h`, `--cpus`, `-m`, `-w`, `-u` readable in it

#### Scenario: RB-007 An entirely blank row counts as if it did not exist
- **WHEN** "Add port", "Add mount", and "Add environment variable" are each pressed once, the new rows stay empty, and the image is filled
- **THEN** the command contains no empty `-p`, `-v`, or `-e` fragments
- **AND** the top of the page reports no problem for those blank rows

### Requirement: Everything still missing is listed at once, and neither copy nor run passes the gate
Validation precedes action: the top's "Still missing before this can run:" lists every problem at once, and "Copy" and "Run here" share the same
validity judgment.

#### Scenario: RB-008 An empty image greys out the Copy button outright
- **WHEN** the image field is cleared
- **THEN** the top reads "Still missing before this can run:" and "Image must not be empty — at least one image is required."
- **AND** "Copy" is greyed and unclickable, and "Run here" refuses as well

#### Scenario: RB-009 Multiple problems are listed at once, each with its row number
- **WHEN** port row 1 lacks a container port while environment row 2 has an `=` in its variable name
- **THEN** the top reads "Port row 1: container port must not be empty." and "Environment row 2: variable name must not be empty or contain =." together
- **AND** it does not stop after the first complaint

#### Scenario: RB-010 Fix the list and the gate opens again
- **WHEN** each listed problem is fixed one by one
- **THEN** the "Still missing before this can run:" block disappears entirely
- **AND** "Copy" and "Run here" become clickable again

### Requirement: Every hint names its row, echoing the original value when needed
Every error that can be judged client-side is caught here: hints carry row numbers down to the exact box, and the odd value the user typed is echoed back verbatim — no guessing who caused it.

#### Scenario: RB-011 A not-a-port value is echoed verbatim in the hint
- **WHEN** port row 1's container port is `abc` (or 0, 70000, 90-80)
- **THEN** the page reads "Port row 1: abc does not look like a port (use 8080 or 8000-8010)."
- **AND** the value echoed in the hint is exactly what the user typed

#### Scenario: RB-012 Ranges pass only when both ends have equal length
- **WHEN** a port row has host port `8000-8010` and container port `80`
- **THEN** the page reads "Port row 1: both sides must be single ports, or ranges of equal length."
- **AND** after changing the container port to `80-90` the complaint vanishes and the command contains `-p 8000-8010:80-90`

#### Scenario: RB-013 Protocol only accepts tcp or udp
- **WHEN** a port row's protocol is neither tcp nor udp
- **THEN** the page reads "Port row 1: protocol can only be tcp or udp."

#### Scenario: RB-014 A mount row missing its source
- **WHEN** mount row 1 has only a container path filled
- **THEN** the page reads "Mount row 1: missing source (host path or volume name)."

#### Scenario: RB-015 A mount's container path must start with /
- **WHEN** mount row 1 has a source filled and the container path written `app/data`
- **THEN** the page reads "Mount row 1: container path must start with /."

#### Scenario: RB-016 Same rule for tmpfs paths
- **WHEN** tmpfs row 1 is written `tmp`
- **THEN** the page reads "tmpfs row 1: path must start with /."

#### Scenario: RB-017 Variable names and label keys must be non-empty and free of =
- **WHEN** environment row 1 has a blank variable name and label row 2's key contains `=`
- **THEN** the page reads "Environment row 1: variable name must not be empty or contain =."
- **AND** the page reads "Label row 2: key must not be empty or contain =."

#### Scenario: RB-018 Health-check retries must be an integer
- **WHEN** "Health check retries" is filled with `3.5`
- **THEN** the page reads "Health check retries must be an integer."

#### Scenario: RB-019 CPU count must be a number
- **WHEN** "CPU count (--cpus)" is filled with `abc`, `0`, or a negative number
- **THEN** the page reads "CPU count must be a number, e.g. 0.5, 1, 2.5."
- **AND** likewise when "Health check retries" is `3.5`, `abc`, or negative — it wants a non-negative integer

### Requirement: Start the container without leaving this screen
"Run here" hands the form's command to `wslc`: by default it backgrounds and returns the container ID instantly; unticked, the foreground output streams line by line;
a running execution can be killed, and whatever `wslc` says is presented as-is.

#### Scenario: RB-020 A background run yields the container ID
- **WHEN** an image is filled, "Run in background" stays ticked, and "Run here" is pressed
- **THEN** the "Run output" box receives the 64-character container ID line written by `wslc run -d`
- **AND** the page reads "Container <that ID> is running; check the Containers page."

#### Scenario: RB-021 Unticking background mode streams the container's output line by line
- **WHEN** "Run in background (-d)" is unticked and the run executes while the container keeps printing
- **THEN** the output lands in the "Run output" box line by line, not held until the container exits

#### Scenario: RB-022 No second trigger while one is running
- **WHEN** a "Run here" execution is in progress
- **THEN** the page reads "Executing…"
- **AND** pressing "Run here" again starts no second `wslc`

#### Scenario: RB-023 The kill message says exactly who was killed
- **WHEN** Kill is pressed while an execution is running
- **THEN** the page reads "The wslc process was killed; a container running in the foreground may have exited with it — check the Containers page."
- **AND** whatever was already written into the "Run output" box stays visible

#### Scenario: RB-024 A failure presents wslc's own error, verbatim
- **WHEN** the run exits non-zero and `wslc` wrote an error description plus one boilerplate sentence to stderr
- **THEN** the page reads that error description, not a bare "failed"
- **AND** the "如果此错误是意外错误…" boilerplate sentence does not appear

### Requirement: "Copy" really copies
The clipboard goes through the browser's native surface (`navigator.clipboard`, no bridge), and what leaves matches the on-screen command character for character;
failure is reported only once it is confirmed the copy truly did not land.

#### Scenario: RB-025 The clipboard holds exactly the on-screen command
- **WHEN** "Copy" is pressed with a valid form
- **THEN** the clipboard content is byte-identical to the on-screen command
- **AND** the page reads "Command copied to the clipboard."

#### Scenario: RB-027 Failure is reported only when the copy truly failed
- **WHEN** the clipboard channel errors out on the spot
- **THEN** the page reads "Copying to the clipboard failed; select the command text by hand."
- **AND** it does not pretend that pasting a complete command into a terminal still works

### Requirement: Read the clipboard's command back and keep editing
"Paste & edit" accepts both this app's own output and hand-written `wslc run` from a terminal; recognized options land in their own controls,
unrecognized ones move wholesale into "Extra arguments", and anything unreadable leaves the form untouched.

#### Scenario: RB-028 All four spellings are recognized
- **WHEN** the clipboard successively holds `wslc run …`, `wslc.exe run …`, an absolute-path `wslc.exe run …`, and `wslc container run …`
- **THEN** all four are read back and the form fills with their respective values
- **AND** each time the page reads "Command read back from the clipboard; keep editing it in the form."

#### Scenario: RB-029 Anything that is not wslc run is refused, form untouched
- **WHEN** the clipboard holds `docker run …`, a bare `wslc`, or `wslc ps`
- **THEN** each reads back as "This is not a wslc run command, so it cannot be read back."
- **AND** the already-filled form does not change by a single character

#### Scenario: RB-030 An empty clipboard gets its own sentence
- **WHEN** "Paste & edit" is pressed while the clipboard holds no text
- **THEN** the page reads "No text on the clipboard — copy a wslc run command first."
- **AND** the form likewise stays unchanged

#### Scenario: RB-031 Read-back fields land in their own boxes and the command changes at once
- **WHEN** a full command carrying `--rm`, `--pull always`, `-e`, `-p` (with bind IP), `-v`, a command and arguments is read back
- **THEN** the matching checkboxes and every box hold the values written in the command, and the port row's bind IP returns to its own box
- **AND** the command on the right reassembles on the spot, no longer showing the old form's values

#### Scenario: RB-032 Unrecognized options move into "Extra arguments" together with their values
- **WHEN** a command carrying `--gpus all`, `--dns 8.8.8.8`, `--ulimit`, or a non-standard `--pull` value is read back
- **THEN** these options with their values appear verbatim in the "Extra arguments (appended verbatim)" box
- **AND** none of them leaks into another control

#### Scenario: RB-033 Drive-letter colons and quoted spaced values both read back
- **WHEN** a read-back command mounts `C:\data:/app:ro` and some value is quoted with spaces inside
- **THEN** the mount row's source reads `C:\data`, the container path reads `/app`, and "Read-only" is ticked
- **AND** the spaced value is not chopped in two by the space

#### Scenario: RB-034 Show → read back → show again yields the same result
- **WHEN** the on-screen command is copied, read straight back via "Paste & edit", and the right side is looked at again
- **THEN** the regenerated command is byte-identical to the original

### Requirement: The pull-policy box does not hardcode a default on wslc's behalf
`--pull`'s real default is missing; the UI's "Default" = emit no such option at all, letting wslc's own default stand.

#### Scenario: RB-035 Untouched shows "Default (pull only if missing)" and the command carries no --pull
- **WHEN** the pull-policy box has never been touched
- **THEN** the select displays "Default (pull only if missing)"
- **AND** the command contains no `--pull`

#### Scenario: RB-036 Choosing never grows --pull never into the command
- **WHEN** the pull policy is set to never
- **THEN** the command contains `--pull never`

#### Scenario: RB-037 Reading back a --pull missing command syncs the box
- **WHEN** a command carrying `--pull missing` is read back
- **THEN** the pull-policy select shows missing in step
- **AND** the command still carries `--pull missing`

### Requirement: Image candidates are a helper, not a gatekeeper
Candidates only lend a hand: if they cannot be fetched the list stays empty, typing by hand is never affected; full references only, no short-name guessing.

#### Scenario: RB-038 Candidates use the full references from wslc images
- **WHEN** this machine's wslc is available with images and the page is entered
- **THEN** the image box's candidate list shows the full registry-prefixed references found in `wslc images`

#### Scenario: RB-039 No candidates, no problem — typing still works
- **WHEN** this machine has no wslc or the image list fails to read
- **THEN** the candidates are empty and no error pops
- **AND** typing an image reference by hand still grows the command
- **AND** without wslc the page stays usable, and pressing "Run here" reads the wslc-missing sentence: "wslc is not available on this machine: install and enable WSL 3 (it ships wslc.exe), or set the AIRSHIP_WSLC_PATH environment variable to its full path."

### Requirement: One click clears everything back to the initial state
"Clear" returns the whole form to its initial state in one go (run-in-background stays ticked); rows, output, and notices are flattened together;
it is refused while an execution is running.

#### Scenario: RB-040 After clearing, the first command is back
- **WHEN** "Clear" is pressed on a form with assorted rows, values, and a past execution
- **THEN** every field returns to its initial state, "Run in background" is still ticked, and added rows are gone
- **AND** the "Run output" and all error/success notices are cleared too, and the command is back to `wslc run -d`

#### Scenario: RB-041 Clearing is refused during an execution
- **WHEN** "Clear" is pressed while a "Run here" is in progress
- **THEN** the button is unclickable and the form and output stay as they are

### Requirement: Pressing "Run here" records that command
The history records the working scene of "this one did not run right, I want to keep editing it": pressing run records it, success or failure aside, newest first,
session-only, never written to disk.

#### Scenario: RB-042 The failed run is in the history too
- **WHEN** "Run here" is pressed and this run fails
- **THEN** the top "Run history" entry is still the command that just ran
- **AND** that row shows the execution moment and the command text verbatim

#### Scenario: RB-043 Newest first; a repeated identical command is recorded once
- **WHEN** two different commands run in sequence, then the newest one is repeated verbatim
- **THEN** the history is ordered newest first
- **AND** the two consecutive identical entries occupy a single row

#### Scenario: RB-044 Past 100 entries, the oldest is pushed out
- **WHEN** more than 100 distinct commands have been run in the session
- **THEN** the history holds only the most recent 100, and the oldest no longer appears

#### Scenario: RB-045 Restore takes the same road as clipboard read-back
- **WHEN** a history row's restore button is pressed (its tooltip reads "Fill this command back into the form and keep editing")
- **THEN** the form fills from that command and the right-hand command follows
- **AND** the page reads "Command read back from the run history; keep editing it in the form."
- **AND** the filled result is exactly what pasting the same command into the clipboard and pressing "Paste & edit" would give

#### Scenario: RB-046 Restoring during an execution only gives a notice
- **WHEN** a row's restore is pressed while a "Run here" is in progress
- **THEN** the page reads "Still executing; cancel or wait for it to finish before restoring from history."
- **AND** neither the form nor the right-hand command changes

#### Scenario: RB-047 With no runs yet, history speaks emptiness
- **WHEN** nothing has been run via "Run here" since this launch
- **THEN** the "Run history" area reads "No command has been run here yet. Executed commands stay here, newest first, up to 100."

#### Scenario: RB-048 Restarting the app wipes the history
- **WHEN** a few commands are run, then the app is closed and reopened
- **THEN** the "Run history" is back to its empty state — history is never written into any file

### Requirement: This page only handles wslc run
Compose, multi-container orchestration, and `wslc build` are not on this screen; long-tail options travel only through the "Extra arguments" box;
the output box only guarantees visibility; kill only kills the process this app started.

#### Scenario: RB-049 No entry point beyond run is findable on screen
- **WHEN** the page is scrolled from top to bottom
- **THEN** every field and row seen belongs to assembling one `wslc run`
- **AND** there is no entry point for compose, multi-container, or `wslc build` anywhere

#### Scenario: RB-050 Long-tail options pass through verbatim, unvalidated
- **WHEN** options like `--mount`, `--ip`, or `--cidfile` are written into "Extra arguments (appended verbatim)", whatever their values
- **THEN** the UI reports no problem about them
- **AND** the command copies them verbatim into the segment where they belong

#### Scenario: RB-051 The output box is plain text, only visible
- **WHEN** a run has produced output; and, before any run, looking at the same box
- **THEN** the box holds plain text — no coloring, no JSON parsing
- **AND** the view sits at the most recently written line; before any run it reads "After a run, the wslc output shows up here."

#### Scenario: RB-052 Kill only kills the wslc this app started
- **WHEN** the pointer hovers over the kill button
- **THEN** the tooltip reads "Kill the wslc process (containers already running in the background are not stopped by this; manage them on the Containers page)"
- **AND** containers already running in the background are unaffected by this button — they belong to the "Containers" page

## Notes at the end of this booklet

**Scenarios explicitly retired from the original (wslc-desktop `run-builder.md`)**:

- `RB-026` (a busy clipboard must not misreport failure) pinned the retry behavior after WinUI's `Clipboard.Flush()` threw `0x800401D0` —
  an implementation detail, not an observable outcome, and airship's clipboard goes through the browser's native surface where that pitfall does not exist; the
  copy-success and copy-failure sentences are pinned by RB-025 / RB-027.
- `RB-053` (switching to English changes this page's wording) retired along with this project's original "Chinese only" decision; see the general note in `docs/specs/index.md`.

**One place reworded from the original**: the original RB-019 listed retries `0` alongside `3.5` and negatives as refused,
yet the original implementation and tests passed exactly `0` (it wants a non-negative integer). This booklet narrows that sentence to the implemented behavior; everything else was migrated verbatim.

Numbering rule unchanged: RB-### are stable and never reused. This edition carries all of 001~053 except 026 and 053, no gaps.
