# airship-wsld-images

## Purpose
wsld's "Images" page: what is read in from `wslc images --format json`, what one row reports, how
search, sorting, and the summary speak, plus the page's two actions (pull `pull` / delete
`rmi [-f]`) — how commands are sent, what the notices say, how cancel and mutual exclusion behave,
and how an in-use refusal upgrades to "force delete". Pulling is not a common action, so it takes no
row of its own: one footer button opens the dialog where the reference is typed, and while a pull
runs that same dialog shows the waited time and the output received. A real percentage is impossible
(the engine on this machine does not stream progress — see `docs/todo.md` TD-009) and is out of scope
for this round; registry-mirror rewriting is likewise out of scope.

### Requirement: what is shown is what this machine has
Data comes only from `wslc images --format json`. Field names are capitalized, numbers arrive as
strings, and one image ID can occupy several rows — all of that is wslc's actual shape; the app
does not compute counts itself and never merges by guessing from IDs.

#### Scenario: IM-001 landing on the Images page loads once automatically
- **WHEN** this machine has images and the "Images" page is opened
- **THEN** without any click the wslc side receives the one command `images --format json`
- **AND** the machine's images are listed one by one, matching row for row what `wslc images` shows by hand

#### Scenario: IM-002 one row reports only these things
- **WHEN** resting on the "Images" page and looking at any row
- **THEN** `repo:tag`, size, and the usage status read on screen
- **AND** the subtle line beneath reads the short ID and the creation time, shaped like "ID aaef90e06523 · created 2026-05-13 10:21"

#### Scenario: IM-003 the container count parses whether written as string or number
- **WHEN** for the same image wslc once writes `"Containers":"2"` and once writes `"Containers":2`
- **THEN** both writings make the row read "Used by 2 containers"

#### Scenario: IM-004 an unparseable count is reported as nobody using it
- **WHEN** the count on a row reads `N/A`, reads empty, or the field is simply absent
- **THEN** that row reads "Not used by any container"
- **AND** the UI never says parsing failed, and the row does not disappear

#### Scenario: IM-005 an untagged image has its own wording
- **WHEN** this machine has an image whose repository and tag both read `<none>`
- **THEN** the row reads "Untagged · <short ID>" instead of throwing `<none>` at the user
- **AND** when there is a repository name but the tag is `<none>`, the row says that repository name itself

#### Scenario: IM-006 two tags of one image take two rows
- **WHEN** an image has two tags on this machine
- **THEN** the list shows two rows named by the two `repo:tag` references
- **AND** the two rows' short IDs and usage counts are identical, yet the UI never merges them by ID

#### Scenario: IM-007 creation time and size are written the way humans read them
- **WHEN** wslc writes the creation time as `2026-05-13 10:21:49 +0800 GMT+8`
- **THEN** the row reads the local moment "2026-05-13 10:21", and the size reads exactly as wslc gives it (e.g. `4.45MB`)
- **AND** when that timestamp cannot be parsed, the row shows wslc's own words verbatim — never blank, never an error

### Requirement: pulling one reference sends only that command
The reference is trimmed before assembly; `-q` is not used, because the trailing `Status:` line in
the detailed output distinguishes "actually downloaded something new" from "already up to date" —
worth two different sentences for the user.

#### Scenario: IM-008 pull sends only `pull <reference>`
- **WHEN** the pull dialog is opened and a reference is typed into its box (with stray spaces around
  it) and "Pull" is clicked
- **THEN** the wslc side receives `pull <reference>` with the surrounding spaces not carried into the command
- **AND** no other command is sent

#### Scenario: IM-009 an empty box sends nothing at all
- **WHEN** the dialog is open with an empty or whitespace-only box and the user presses Enter in it
- **THEN** the screen reads "Enter an image reference to pull first, e.g. docker.1ms.run/library/redis:7."
- **AND** the wslc side receives no command, and the "Pull" button is unpressable

#### Scenario: IM-010 Enter is the same as clicking Pull
- **WHEN** a reference is typed in the dialog's box and Enter is pressed
- **THEN** it behaves exactly like clicking "Pull": `pull <reference>` goes out, and the in-progress marker and notice area start together

#### Scenario: IM-011 a fresh download reports "Pulled"
- **WHEN** `wslc pull` exits 0 with `Status: Downloaded newer image for X` in its output
- **THEN** the notice reads "Pulled X"
- **AND** the list then refreshes once by itself, sending exactly one extra `images --format json`

#### Scenario: IM-012 already current reports "up to date"
- **WHEN** the pull is for an image already on this machine and the output reads `Status: Image is up to date for X`
- **THEN** the notice reads "X is already up to date", not "Pulled X"
- **AND** the list likewise refreshes exactly once

#### Scenario: IM-013 no Status line still wraps up
- **WHEN** `wslc pull` exits successfully but its output holds no `Status:` line at all
- **THEN** the notice says "Pulled X"
- **AND** the UI never claims a parse failure and shows no error bar

#### Scenario: IM-014 a wrong pull can be cancelled, and cancelled means it did not happen
- **WHEN** a pull is in progress and the user clicks "Cancel" during it
- **THEN** the notice reads "Cancelled pull of X" and no error bar appears
- **AND** that pull process is killed and the list is not refreshed

### Requirement: while a pull runs, its dialog stays open and its time truly moves
The `wslc pull` on this machine emits no output mid-run (pipes, files, pseudo-TTY — all three
observed delivering the whole text at process exit), so only two things can be shown as they are
while it runs: the command line sent out, and the waited time ticking second by second. Output
lines appear on screen when they arrive; the UI invents no percentages and no layer counts.

#### Scenario: IM-040 clicking Pull fills the dialog with this round
- **WHEN** the pull dialog is opened, a reference is typed and "Pull" is clicked
- **THEN** the dialog reads the `wslc pull <reference>` line sent out, plus this round's reference
- **AND** the dialog reads "waited 0s"

#### Scenario: IM-041 the waited time advances second by second
- **WHEN** a pull has been running 3 seconds without finishing
- **THEN** the dialog's line has reached "waited 3s", and this single number is the only one of its kind on screen — old values are not stacked

#### Scenario: IM-042 past one minute it switches to minutes and seconds
- **WHEN** a pull has waited 65 seconds
- **THEN** the dialog reads "waited 1m 05s", the seconds zero-padded to two digits

#### Scenario: IM-043 output arrives line by line, verbatim
- **WHEN** the pull's output arrives in several chunks, whole lines inside
- **THEN** the dialog reads those raw lines in arrival order — no rewriting, no filtering, no deduplication
- **AND** before a single line has arrived the dialog says "The wslc on this machine only reports detailed output once it finishes."

#### Scenario: IM-044 a line split across two chunks shows as one line
- **WHEN** one line arrives split into two chunks, the first ending without a newline
- **THEN** the dialog holds exactly one entry for it — the front half never flashes up as its own row first

#### Scenario: IM-045 the dialog's Cancel exists only while running
- **WHEN** the open dialog is inspected during a pull and its "Cancel" is clicked
- **THEN** the running dialog reads a "Cancel" button, while a closed-out one only has "Close"
- **AND** the outcome matches IM-014; the dialog rests at "Cancelled" and stays open
- **AND** while the pull runs, Escaping or clicking beside the dialog does not dismiss it — that is
  where this round's Cancel is

#### Scenario: IM-046 after wrap-up the dialog does not close itself
- **WHEN** a pull wraps up successfully
- **THEN** the dialog is still open, its line now "Done · took Ns", and the timer no longer advances
- **AND** the notice area speaks per IM-011 / IM-012, and the dialog and the notice describe the same round

#### Scenario: IM-047 a failed pull stays in the dialog and says which step failed
- **WHEN** a pull wraps up with a non-zero exit code
- **THEN** the dialog rests at "Failed", inside it reads IM-029's cleaned-up error sentence, and the dialog does not disappear
- **AND** the error bar hangs alongside; after closing the dialog the error bar is still there

#### Scenario: IM-048 the next round counts from zero, in this dialog or a reopened one
- **WHEN** another pull starts — in the open dialog, or after a wrapped-up one was closed ("Close" or
  Esc counts) and the dialog opened again
- **THEN** the new round's timer restarts at "waited 0s" and its output area carries no lines from the previous round
- **AND** closing the dialog does not disturb the results already reported: list, notice, and button
  states are as if it were never closed

### Requirement: one delete hands over exactly one reference
Observed: `wslc rmi A B C` stops at the first failure and never processes the rest — hence one
reference per row. Force delete really takes the image off the disk and leaves its containers
unable to start again; that is a destructive action, not offered ordinarily.

#### Scenario: IM-015 delete asks first; an unused image hears "this only untags"
- **WHEN** delete is clicked on a row no container references
- **THEN** the question reads "Delete image reference X?" plus "If this image has other tags, this step only untags the current one."
- **AND** answering "Cancel" means wslc receives no command at all

#### Scenario: IM-016 a referenced image gets the whole story inside the question
- **WHEN** delete is clicked on a row referenced by N containers
- **THEN** the question adds "This image is referenced by N containers; a plain delete will be refused — you can then choose force delete."
- **AND** that sentence is only a forewarning: answering "Delete" still sends `rmi <reference>` without `-f`

#### Scenario: IM-017 how a clean deletion is reported
- **WHEN** `rmi` (or `rmi -f`) exits with code 0
- **THEN** the notice reads "Deleted X", and after one list refresh that row is gone
- **AND** the row's button returns to the plain delete state

#### Scenario: IM-018 an in-use refusal swaps that row's button
- **WHEN** the plain delete is refused and stderr holds the `must force` / `unable to remove repository reference` class
- **THEN** the row's button upgrades to the force-delete tier: both tooltip and accessible name read "Force-delete image reference (wslc rmi -f)", and the icon switches to the danger tone
- **AND** the error bar gets one appended sentence: This image is used by containers; click "Force delete" once more to remove it from disk.

#### Scenario: IM-019 other failures never get this option
- **WHEN** the failure is a missing image (`WSLC_E_IMAGE_NOT_FOUND`) or any other error
- **THEN** the row's button stays at the plain tier (tooltip "Delete image reference (wslc rmi)", no danger tone), and the error bar carries no appended sentence

#### Scenario: IM-020 force delete is a second explicit action
- **WHEN** a row already upgraded to "Force delete" is clicked again and the question is answered in the affirmative
- **THEN** the question reads "Force-delete image: this image is referenced by N containers; after the forced delete those containers will not be able to start again."
- **AND** only now goes out `rmi -f <reference>`; answering "Cancel" leaves the wslc side hearing nothing

#### Scenario: IM-021 one delete removes one reference
- **WHEN** an image has two tags and the user deletes one of its rows
- **THEN** exactly one `rmi <that row's reference>` is sent, not both tags together
- **AND** the other row stays in the list unchanged

#### Scenario: IM-022 an untagged image deletes itself
- **WHEN** a delete is initiated on an "Untagged · <short ID>" row
- **THEN** the wslc side receives `rmi <image ID>`, never `rmi <none>:<none>`

#### Scenario: IM-023 a manual refresh does not wipe the force tier
- **WHEN** a row has already become "Force delete" and the user refreshes while it is still referenced
- **THEN** the row sits in the force tier before and after the refresh (tooltip unchanged), never flickering back to the plain delete mid-way
- **AND** the option does not require failing a plain delete all over again

#### Scenario: IM-024 when the usage disappears the entry is withdrawn
- **WHEN** a row was "Force delete" but after a refresh no container references it any more
- **THEN** the button returns to the plain tier (tooltip back to "Delete image reference (wslc rmi)", danger tone withdrawn) and the UI no longer offers the `-f` route

### Requirement: one action runs at a time
Pull and delete share one latch; replacing the list mid-run would let the user click a row that
has just been flushed away, so no refresh happens during an action. When actions follow each other,
stale and fresh results side by side invite misreading — the old message always yields.

#### Scenario: IM-025 other actions are unpressable meanwhile
- **WHEN** a pull or delete is in progress
- **THEN** the "Pull" button and every row's delete button are disabled
- **AND** force-clicking a second time still cannot make the wslc side grow a second process

#### Scenario: IM-026 the list is not read during an action
- **WHEN** a pull or delete is in progress and the user clicks refresh
- **THEN** no `images --format json` goes out meanwhile; the list stays the same rows

#### Scenario: IM-027 everything returns to normal when the action ends
- **WHEN** a pull or delete wraps up (success, failure, or cancellation all count)
- **THEN** "Pull" and the per-row delete buttons become pressable again, and refresh sends `images --format json` as usual

#### Scenario: IM-028 starting a new action clears the old notice
- **WHEN** the previous green notice or red error bar is still up and the user starts another pull or delete
- **THEN** both slots empty at once, never sharing the screen with this round's result

#### Scenario: IM-029 failure speaks one cleaned-up sentence
- **WHEN** an action fails and wslc wrote an error description, an `错误代码:` line, and the "file an issue" boilerplate onto stderr
- **THEN** the error bar reads the description and the error-code line, and not the boilerplate
- **AND** the green notice stays empty and the list keeps the rows from the last success

#### Scenario: IM-049 only the row under delete spins
- **WHEN** a delete is in progress on one reference
- **THEN** that row spins a busy indicator and no other row does
- **AND** while nothing is in flight, while a pull is in flight, and again after the delete wraps up, no row spins

### Requirement: wslc's output shapes all parse
With no images the output is empty; normally it is one object per line; the same data may also
arrive as a JSON array or an indented block. An unreadable line must say which line, and name it as "image" data.

#### Scenario: IM-030 empty output is not an error
- **WHEN** this machine has no images and wslc prints not one character
- **THEN** no error bar appears
- **AND** the summary slot reads "No images on this machine yet"

#### Scenario: IM-031 a changed layout keeps the rows
- **WHEN** the same images are laid out as one object per line, a JSON array, or an indented JSON block
- **THEN** the listed image rows and fields are exactly the same — none extra, none missing

#### Scenario: IM-032 an unreadable line names itself
- **WHEN** one line of wslc's output is not valid image JSON
- **THEN** the error bar reads which line it was, plus that line's source snippet
- **AND** it names the failure as "image" data gone wrong (as in "wslc output line 3 is not valid image JSON"), not a vague "parse failed"

#### Scenario: IM-033 a failed read keeps the already-visible list
- **WHEN** the previous load succeeded and this `wslc images` run exits non-zero
- **THEN** the list still shows the previous rows, with no content cleared
- **AND** the error bar appears alongside, and disappears on the next successful load

#### Scenario: IM-034 an unfinished refresh does not stack another
- **WHEN** "refresh" is clicked again while a read is still running
- **THEN** this round is skipped outright; the wslc side never holds two `images` calls at once and the UI does not flicker

### Requirement: finding an image needs no paging; order and summary speak of the whole set
Search picks only among data already read back; it never spawns a process. The default order only
serves "when cleaning up, look at the useful ones first": referenced images come first. Images do
not start and stop like containers, so this page never auto-polls.

#### Scenario: IM-035 typing filters immediately without disturbing wslc
- **WHEN** any substring of an image's repository, tag, or ID is typed into the search box (placeholder "Search repo / tag / ID")
- **THEN** the list instantly keeps only matching rows; matching is case-insensitive and not anchored
- **AND** through typing and clearing alike, the wslc side receives not one extra command

#### Scenario: IM-036 nothing matches
- **WHEN** the search term filters out every row
- **THEN** "No matching images" reads on screen, and no error bar appears

#### Scenario: IM-037 referenced images sort first
- **WHEN** the machine has both container-referenced and unreferenced images
- **THEN** the referenced rows come first
- **AND** within one tier the order is repository name then tag, both case-insensitive

#### Scenario: IM-038 the summary reports the whole set
- **WHEN** the machine has N images, M of them tagged, K in use by containers
- **THEN** the screen reads "N images · M tagged · K used by containers"
- **AND** while a search term narrows the visible rows to a few, these three numbers do not change

#### Scenario: IM-039 resting on the page changes nothing by itself
- **WHEN** the user sits on the "Images" page touching nothing
- **THEN** the page footer reads "· Images do not change on their own; the list refreshes after a pull or a delete"
- **AND** apart from the single load on entry, the wslc side receives no further `images` request
