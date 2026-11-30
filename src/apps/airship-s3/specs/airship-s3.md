# airship-s3

## Purpose
S3 governs "what is visible once an object-storage endpoint is connected, and what a click
does": the connections and their memory, buckets and one-level object lists, upload and
download (including the drag-and-release family), preview, deletion, object rename, bucket
creation and temporary links. Interface looks (column widths, alignment, whether an icon is
pretty) are not here — that is `just shot` territory. Every quoted sentence in this book must
be readable verbatim on screen. Requests are issued exclusively by the backend process that
ships inside the package (its criteria live in `src/runtime/specs/backend.md`); the window
never connects to an endpoint directly — the `net` declaration, with its CSP tier and
same-origin exemption, retired as a whole family on 2026-11-24 (see the closing notes in
`bridge.md` and `app-model.md`).

### Requirement: A source is five things; miss one and no request goes out
Rationale: name, endpoint, region, two keys — the name exists because one machine stores
several sources and you must still tell whose is whose. The cost of a mistyped value is
"looks connected, is not", so the reason is read out on the spot rather than sending a
request doomed to fail. The sentence once pinned to the card's bottom — 「All five fields are
stored in local settings, Secret Key in plain text.」 — retired on 2026-11-20: it described the
storage method, which the user can neither tune nor change facing such a line; plain-text
storage belongs in the docs.

#### Scenario: OS-001 First launch lays out the five fields
- **WHEN** S3 opens while no source has ever been stored on this machine
- **THEN** the top bar reads 「No endpoint connected yet」
- **AND** the UI shows the five fields: name, endpoint, region, Access Key, Secret Key

#### Scenario: OS-002 A malformed endpoint is explained in place; not one request goes out
- **WHEN** the endpoint is typed `localhost:9000` (missing scheme) and 「Connect」 is pressed
- **THEN** 「The endpoint must start with http:// or https://, got localhost:9000」 is readable
- **AND** the endpoint received no request at all

#### Scenario: OS-003 Whatever is missing is named as such
- **WHEN** 「Connect」 is pressed with Access Key left empty
- **THEN** 「The Access Key is empty」 is readable, and the endpoint received no request at all

#### Scenario: OS-004 After connecting, the source button in the top bar reads the source's name
- **WHEN** connecting to `http://localhost:9000` under the name 「家里的」
- **THEN** the source button in the top bar reads 「家里的」
- **AND** opening it, that source's row in the column reads 「家里的」
- **AND** the left rail lists the bucket names on the endpoint

#### Scenario: OS-005 All five are remembered; reopening connects straight through
- **WHEN** after one successful connection the app is closed and reopened
- **THEN** the five fields are not laid out again; the left rail directly shows the last buckets
- **AND** reopening the card, the five fields still hold those same five values

#### Scenario: OS-039 Esc or a click outside the card folds it away
- **WHEN** with a source already stored the card is opened from 「Connection settings」 and Esc is pressed (or the backdrop clicked)
- **THEN** the five fields are no longer readable, and the source button still reads its old name
- **AND** the bucket list in the left rail is unchanged

#### Scenario: OS-040 With no source at all, the five fields cannot be folded away
- **WHEN** no source was ever stored, the card is open, and Esc is pressed or the backdrop clicked
- **THEN** the five fields stay — folding them would leave nothing to click

### Requirement: What the endpoint says is translated into a readable next sentence
Rationale: the SDK throws back names like `AccessDenied` and `NetworkingError`; a reader of
those alone cannot tell which field to fix.

#### Scenario: OS-006 A refused key reads as a refused key
- **WHEN** the endpoint answers 403 to every request
- **THEN** 「The endpoint rejected this key (403)」 is readable
- **AND** endpoint-internal names like `AccessDenied` are nowhere to be read on screen

#### Scenario: OS-007 Nobody answering reads as "cannot reach"
- **WHEN** no service listens at that address at all
- **THEN** a sentence starting with 「Cannot reach the endpoint (」 is readable, and the left rail has no buckets

### Requirement: One level's objects: directories first, and everything reachable
Rationale: object storage has no directories; slashes in keys plus a delimiter are the only
thing that reads as a hierarchy.

#### Scenario: OS-008 Selecting a bucket lists the level under its root
- **WHEN** demo is clicked in the left rail
- **THEN** directory rows like `logs/` sort before object rows and keep the trailing slash
- **AND** object rows read out name, size, and modified time

#### Scenario: OS-009 Entering a directory and returning are two faces of the same level
- **WHEN** entering `logs/` then clicking the bucket name in the breadcrumb
- **THEN** inside, the table holds that level's objects; back out, it is the bucket root again

#### Scenario: OS-010 An empty slot says so plainly
- **WHEN** entering a prefix whose inside is nothing
- **THEN** 「Nothing in here」 is readable

#### Scenario: OS-033 A freshly created directory holds a row too, and entering it is empty
- **WHEN** 「New directory」 is pressed at the bucket root and `pic` is typed
- **THEN** the endpoint holds the key `pic/`, zero bytes inside
- **AND** the list shows `pic/` as a directory row, and entering it reads 「Nothing in here」

#### Scenario: OS-034 A directory name with a slash, or empty, is refused in place
- **WHEN** the name is `a/b` (or empty) and 「Create」 is pressed
- **THEN** 「Do not put a slash in the directory name; create one level at a time」 and 「The directory name is empty」 are readable respectively
- **AND** no extra key appears on the endpoint

#### Scenario: OS-035 Do not create a second directory of a name this level already has
- **WHEN** the `logs/` row is already listed and another directory named `logs` is created
- **THEN** 「This level already has a directory named logs」 is readable, and the endpoint received no upload

#### Scenario: OS-036 Deleting an empty directory retires its row
- **WHEN** the delete button on the `pic/` row is pressed and yes is answered to 「Delete directory pic? This only removes the directory marker; the objects already inside are left alone.」
- **THEN** the `pic/` key is gone from the endpoint, and the row leaves the list
- **AND** the top bar reads 「Deleted directory pic」

#### Scenario: OS-037 With objects inside, only the marker is deleted
- **WHEN** `logs/` still holds objects, its delete button is pressed, and yes is answered
- **THEN** the `logs/` marker is gone from the endpoint while every object inside is untouched
- **AND** the row stays, and the top bar reads 「The directory marker of logs is gone; it still holds objects, so the row stays」

#### Scenario: OS-038 A directory inferred from objects has no marker to delete
- **WHEN** a prefix exists as one row only because of the objects rolled up inside it (no zero-byte marker on the endpoint), and its delete button is pressed
- **THEN** 「logs is a directory inferred from the objects inside it; there is no separate marker to delete」 is readable
- **AND** nothing whatsoever is deleted on the endpoint

### Requirement: Paging: one batch always asks for 500 keys, and the UI draws exactly the rows the endpoint returns
Rationale: in ListObjectsV2, `MaxKeys` counts **keys**, not **rows** — a directory row rolled
up from several keys still costs them all, so one response can carry far fewer rows than 500
(2026-11-20 RustFS field observation: the 50 tier returned only 25 directory rows). Decided
2026-11-21 to "take them as they come": no page stitching, no per-page tier — one batch is one
call, and the row count follows the response. Vendors keep different books on "how many keys a
directory costs" (AWS counts one rolled-up entry, RustFS counts the underlying keys); the app
cannot out-ledger that. Forward paging eats the endpoint's token; there is no backward API, so
「Previous page」 replays the token the app remembered along the way. The row count is not
exact, so "page N" cannot be read out — the footer reads 「M on this page」. Switching batches
replaces the whole batch; delete and upload refreshes stay on the current batch — nobody
should be bounced back to batch 0 by their own action.

#### Scenario: OS-054 Previous page returns to the batch just read
- **WHEN** paging forward to the second batch and pressing 「Previous page」
- **THEN** the table still holds the first batch exactly as read — one row more or less, neither

#### Scenario: OS-055 Deleting one object stays on the current batch
- **WHEN** an object in the second batch is deleted and yes is answered
- **THEN** after the refresh 「M on this page」 shows one fewer than before, and the batch's other rows all remain
- **AND** 「Previous page」 is still pressable

#### Scenario: OS-057 Row numbers count per batch, restarting from 1 on every switch
- **WHEN** the row-number column of the first batch is checked, then the second batch
- **THEN** the first batch's first row reads 1 and its last row reads the batch's row count
- **AND** the second batch's first row also reads 1; directory rows count as rows too

#### Scenario: OS-059 Listing requests always ask for 500 keys; the footer reads the row count verbatim
- **WHEN** entering a level with 600 objects
- **THEN** the listing request the endpoint received carries `max-keys=500`
- **AND** the table holds 500 rows, 「500 on this page」 is readable, and 「Next page」 is pressable

#### Scenario: OS-060 Far fewer rows than 500 is still one batch: directory rows burn the keys, the app asks no extra
- **WHEN** entering a level with 30 directories of 30 objects each (the endpoint bills by keys)
- **THEN** the table shows only the directory rows the endpoint returned once, and that batch cost the endpoint a single listing request
- **AND** 「Next page」 is pressable; pressing it shows the next batch's directory rows, numbered from 1

#### Scenario: OS-061 A batch that holds everything has no next page
- **WHEN** entering a level with only 60 objects
- **THEN** the table holds 60 rows, 「60 on this page」 is readable, and both 「Previous page」 and 「Next page」 are dead

### Requirement: Upload and download: the same byte count on both ends of the wire
Rationale: this stretch of road is worth exactly "what arrived is unchanged", so the criteria
count bytes, not how pretty the progress is. The drag-and-release family and the 「Upload」
button share one road: the landing spot is always the current level, and the receipt is the
same sentence; both sources resolve to a local path first (dropped items resolved in place on
the renderer side), and the backend process reads the bytes at that path, writing while
receiving.

#### Scenario: OS-012 Uploads land in the current level
- **WHEN** two local files are picked and uploaded while inside the `logs/` level
- **THEN** the endpoint holds those two keys under the `logs/` prefix
- **AND** the top bar reads 「Uploaded 2 objects」

#### Scenario: OS-013 A big file finishes in parts, and the endpoint's copy matches the local length
- **WHEN** a 40 MB file is uploaded
- **THEN** the object on the endpoint is 40 MB, and every part except the last is at least 8 MB
- **AND** while it runs the top bar reads 「Uploading name (done/total parts)」

#### Scenario: OS-014 Downloads land where chosen, byte-for-byte identical
- **WHEN** an object's download button is pressed and a local destination is given
- **THEN** the file at that destination has exactly the endpoint copy's byte count
- **AND** the top bar reads 「Downloaded name」

#### Scenario: OS-041 A file hovering in the window, unreleased, reads its landing spot
- **WHEN** inside `demo` at the `logs/` level, a file is dragged into the window and held unreleased
- **THEN** 「Drop to upload to demo/logs/」 is readable on screen
- **AND** the endpoint has received no upload yet

#### Scenario: OS-042 Releasing a drop uploads into the current level
- **WHEN** two files are dropped and released inside the `logs/` level
- **THEN** the endpoint holds those two keys under the `logs/` prefix, and the list shows the two rows
- **AND** the top bar reads 「Uploaded 2 objects」

#### Scenario: OS-043 Releasing without a bucket selected names the missing step
- **WHEN** no bucket has been entered and a file is dropped and released
- **THEN** 「Pick a bucket on the left first — dropped files need a place to land」 is readable
- **AND** the endpoint received no upload

#### Scenario: OS-044 With the connection card open, dropped items do nothing
- **WHEN** a file is dropped and released while the 「Connection settings」 card is open
- **THEN** the five fields are still open, and the endpoint received no upload

#### Scenario: OS-045 An unreadable dropped item reads this one sentence
- **WHEN** the dropped item's bytes cannot be read (the folder kind of drop target)
- **THEN** 「The dropped item could not be read; nothing was uploaded」 is readable
- **AND** the endpoint received no upload

#### Scenario: OS-063 A download cut in half leaves no partial file at the destination
- **WHEN** a download receives some bytes and then the connection dies
- **THEN** a sentence starting with 「Cannot reach the endpoint (」 is readable
- **AND** no half-written file remains at the chosen local destination

#### Scenario: OS-064 An object the endpoint reports at 300 MB downloads as normal — no refusal sentence
- **WHEN** the 300 MB-reported object is downloaded to a chosen local destination
- **THEN** no wording about a size limit or refusal is readable, and the top bar reads 「Downloaded name」
- **AND** the destination file's byte count matches what the endpoint reported

#### Scenario: OS-065 The backend dying mid-flight fails the running transfer on the spot
- **WHEN** the backend process exits while a transfer is still in progress
- **THEN** 「The backend process exited mid-flight; transfers under way did not finish」 is readable
- **AND** the top bar no longer reads the in-progress transfer sentence

### Requirement: The preview is reserved for types it recognizes
Rationale: the preview exists to "check at a glance whether this is the file". Drawing unknown
bytes by force misleads more than drawing nothing.

#### Scenario: OS-016 Text objects read out verbatim, Chinese intact
- **WHEN** a txt object is selected
- **THEN** the right pane shows the two Chinese lines as they are in the file

#### Scenario: OS-017 Image objects come from a locally generated image URL
- **WHEN** a png object is selected
- **THEN** the image shown uses a locally minted `blob:` address, not an endpoint address

#### Scenario: OS-018 An unrecognized type gets no preview, and the type is named
- **WHEN** an object reporting `application/zip` is selected
- **THEN** 「No preview for this type (application/zip)」 is readable

#### Scenario: OS-019 The preview has a ceiling; past it both numbers are read out
- **WHEN** a 9 MB text object is selected
- **THEN** 「It is 9 MB, over the 8 MB preview limit」 is readable
- **AND** the endpoint was asked only for the details; those nine megabytes were never carried back

### Requirement: Destructive actions ask first; an answer is what makes them count
Rationale: whatever is deleted from an endpoint has no trash can.

#### Scenario: OS-020 Asked once; answering "no" moves nothing
- **WHEN** the delete button is pressed and no is answered to 「Delete name? This copy on the endpoint will be gone.」
- **THEN** the endpoint's copy is still there, the row is still in the list, and 「Deleted」 is nowhere in the top bar

#### Scenario: OS-021 Answering "yes" removes it from the endpoint
- **WHEN** the same action is answered yes
- **THEN** the row leaves the list, and the top bar reads 「Deleted name」

### Requirement: Rename hangs only on object rows: a new key on the endpoint, bytes untouched
Rationale: S3 has no "rename" operation; the only case with an API is the object — copied
server-side to a new key, then the old one deleted. Directories have no whole-directory rename
API (moving just the zero-byte marker leaves the objects under the old prefix — more deceptive
than doing nothing), and buckets have no rename operation at all, so neither gets an entry
point. The single server-side copy tops out at 5 GB; beyond that the request is refused on the
spot. Input goes through a centered modal: it used to be an inline bar under the top bar — too
far from the clicked row — replaced on 2026-11-20, per field observation, by a modal of the
same shape as the connection card.

#### Scenario: OS-046 Renaming an object swaps the key on the endpoint; the bytes are untouched
- **WHEN** the rename button on the `说明.txt` row is pressed, the modal's field is changed to `备注.txt`, and 「Apply」 is pressed
- **THEN** the modal reads out the current key `说明.txt`; afterwards the endpoint holds the key `备注.txt`, the key `说明.txt` is gone, and both copies are byte-identical
- **AND** the list shows the `备注.txt` row, and the top bar reads 「Renamed 说明.txt → 备注.txt」

#### Scenario: OS-047 An empty, slashed, or unchanged new name is refused in place
- **WHEN** `说明.txt` is "renamed" to `a/b` (or empty, or left identical to the original) and 「Apply」 is pressed
- **THEN** 「Do not put a slash in the new name; rename only within this level」, 「The new name is empty」 and 「The name did not change; nothing would move」 are readable respectively
- **AND** the endpoint received no copy or delete request

#### Scenario: OS-048 An object of that name already in this level must not be overwritten
- **WHEN** this level already holds `pic.png`, and that name is typed for `说明.txt` and 「Apply」 is pressed
- **THEN** 「This level already has an object named pic.png」 is readable
- **AND** on the endpoint both `说明.txt` and `pic.png` remain exactly as they were

#### Scenario: OS-049 Past the server-side copy limit: refused before anything starts, both numbers read out
- **WHEN** the rename button is pressed on the row the endpoint reports at 6 GB
- **THEN** 「This object is 6.0 GB, over the 5 GB server-side single-copy limit; it cannot be renamed」 is readable
- **AND** the rename modal never opens, and the endpoint received no copy request

#### Scenario: OS-050 Directory rows and bucket rows have no rename button
- **WHEN** the actions column of the `logs/` row and the bucket rows in the left rail are inspected
- **THEN** the directory row still carries only the one delete button, and bucket rows carry no action buttons at all
- **AND** the word 「Rename」 is nowhere readable on screen outside object rows

#### Scenario: OS-051 Cancel, Esc, or a backdrop click on the rename modal folds it away; the endpoint stays untouched
- **WHEN** the rename modal of `说明.txt` is open and 「Cancel」 is pressed (or Esc, or the backdrop clicked)
- **THEN** the modal is gone, `说明.txt` is still on the endpoint, and no copy or delete request arrived

### Requirement: Bucket creation and temporary links each get one plain sentence
Rationale: an ill-formed bucket name is judged locally — no need to make the endpoint answer
in English; a link's validity decides whether it can be handed to someone else.

#### Scenario: OS-022 A bad bucket name reads out the exact rule it broke
- **WHEN** a new bucket's name is typed `My_Bucket`
- **THEN** 「Bucket names may only use lowercase letters, digits, and hyphens」 is readable
- **AND** no extra bucket appears on the endpoint

#### Scenario: OS-023 A valid name is created and enters the left rail
- **WHEN** the name `new-demo` is typed and created
- **THEN** new-demo appears in the left rail, and the top bar reads 「Bucket new-demo created」

#### Scenario: OS-024 A temporary link is copied to the clipboard, its validity read out
- **WHEN** an object is selected and 「Copy temporary link」 is pressed
- **THEN** the address in the clipboard carries its signature and states an expiry of one hour
- **AND** the top bar reads 「Temporary link copied, valid for one hour」

### Requirement: Several sources on one machine; switching sources switches the whole list
Rationale: a self-hosted bucket and a cloud one coexist routinely; leaving the old endpoint's
buckets on screen only makes people believe they are still there. Sources live in the top bar's
source button: closed it reads the current one, open it is a column of sources — each row
reads only the name, never the host (2026-11-22, he named it for removal: recognizing a source
is exactly the name the user gave it, and a host on the right only stretches the row).
「Add source」 sits last. This family was added 2026-11-08 — the old shape stored a single
connection with no room for a second source; that entry was **not migrated**, and after
upgrading the form gets filled once more (a compatibility shim for a text box that changed
shape was not worth it).

#### Scenario: OS-025 Editing the current source to another endpoint hides the old one's buckets
- **WHEN** the endpoint is changed to another provider's address in the top bar's 「Connection settings」 and saved
- **THEN** the left rail shows that endpoint's buckets, and bucket names unique to the previous endpoint no longer appear

#### Scenario: OS-026 After adding a source the column reads two names, with 「Add source」 last
- **WHEN** the source button is opened, its last row 「Add source」 is used, and a second source is filled in and connected
- **THEN** both source rows are in the column, each reading its own name
- **AND** 「Add source」 is still the last row

#### Scenario: OS-027 Clicking another source replaces the bucket list wholesale
- **WHEN** the source button is opened and another row in the column is clicked
- **THEN** the left rail shows that source's buckets, and bucket names unique to the previous source no longer appear

#### Scenario: OS-028 Only the current row in the column carries the "current" highlight
- **WHEN** there are two sources, the current one is the newly added one, and the first is clicked back
- **THEN** every time exactly the current row carries the "current" highlight, the other does not

#### Scenario: OS-029 Reopening returns to the source last used
- **WHEN** after switching back to the first source the app is closed and reopened
- **THEN** the source button reads the first source, and the left rail shows its buckets
- **AND** the second source is still in the column

#### Scenario: OS-030 A duplicate name is said on the spot, and the column grows no extra row
- **WHEN** adding a source with a name already used
- **THEN** 「There is already a source named "本机", pick another name」 is readable
- **AND** the column still has exactly two source rows

#### Scenario: OS-031 Deleting the current source from the card promotes the remaining one and lists its buckets
- **WHEN** 「Remove this source」 is pressed in the top bar's 「Connection settings」 and yes is answered
- **THEN** the source button now reads the remaining one, and the left rail shows its buckets
- **AND** the stored list in settings holds exactly one entry, and the current one is it

#### Scenario: OS-032 Deleting the last source returns to the never-connected shape
- **WHEN** even the final source is deleted from the connection card
- **THEN** the source button reads 「No endpoint connected yet」, and the column holds only 「Add source」
- **AND** the five fields stay open, ready for the next entry

#### Scenario: OS-062 The card title says whether this is an add or an edit
- **WHEN** the card is opened from 「Add source」 in the source button's column
- **THEN** the card's title reads 「Add source」
- **AND** opened from the top bar's 「Connection settings」 the title reads 「Edit source」, and 「Add source」 is not readable

### Requirement: The interface speaks Simplified Chinese when asked
Rationale: the language machinery is the SDK's (book `lang.md`, LA); this book pins this app's
own Chinese wording. The English sentences above stay what the interface speaks while the
language is English. Whatever the endpoint hands back — bucket names, object keys, preview
bytes, the backend's own sentences — is user data or the backend's wording, and no language
switch touches it.

#### Scenario: OS-066 switching to 简体中文 turns the console's own wording Chinese
- **WHEN** the language switcher is set to 「简体中文」
- **THEN** the top bar's buttons read 「连接设置」, 「刷新」 and 「新建存储桶」, and the left rail's title reads 「存储桶」
- **AND** opening the source button, the column's last row reads 「添加来源」

#### Scenario: OS-067 a sentence already on screen re-paints in Chinese after the switch
- **WHEN** the error strip reads 「Pick a bucket on the left first — dropped files need a place to land」 and the language then switches to Chinese
- **THEN** the same strip reads 「请先在左侧选择一个存储桶——拖入的文件需要落点」 without another click

#### Scenario: OS-068 switching leaves names and data coming from the endpoint untouched
- **WHEN** an error strip reading 「The endpoint rejected this key (403)」 and a preview of `说明.txt` are both on screen, and the language switches to Chinese
- **THEN** the bucket breadcrumb still reads `demo`, the row still reads `说明.txt`, and the preview's two Chinese lines are byte-for-byte what they were
- **AND** the error strip keeps 「The endpoint rejected this key (403)」 verbatim — the backend's sentence is not this app's to translate

#### Scenario: OS-069 the language choice is remembered by this app alone
- **WHEN** 「简体中文」 is chosen, then a fresh launch reads the same settings back
- **THEN** this app's settings entry `lang` reads `zh`, and the first painted left rail title is 「存储桶」

### Requirement: One settings view holds language, theme and the app's own version
Rationale: the console's own switches live behind one entry instead of scattered over the bar.
「Settings」 opens it in place — the same centered shape as the connection card, no second
window — and 「Back」 closes it again. Whatever comes from the endpoint never passes through it.

#### Scenario: OS-070 「Settings」 opens a view with the language, theme and version lines
- **WHEN** 「Settings」 is pressed in the top bar, and the language switcher inside is set to 「简体中文」
- **THEN** the view reads the lines 「Language」 and 「Theme」, a line starting 「Version 」, and 「Back」 closes it
- **AND** after the switch the same two lines read 「语言」 and 「主题」

#### Scenario: OS-071 the version line reads the version this app is packaged with
- **WHEN** the settings view is open
- **THEN** the line reads 「Version 」 followed by the version carried by this app's own package, not a hand-copied number

#### Scenario: OS-072 choosing Dark keeps the interface dark and survives relaunch
- **WHEN** 「Dark」 is chosen in the settings view, and the app is closed and reopened
- **THEN** the interface is dark again, and opening the view the theme line still reads 「Dark」

---

Note: **OS-011 (one page of 500, "and more" continuing pages) was explicitly deleted on 2026-11-20**.
It gave way to the "paging: three tiers of 50/100/200 per page" family (OS-052~056) — appended
lists cannot read out "which page", and changing tiers cannot un-append just the added batches;
whole-page replacement was what the tiers and page numbers deserved. Numbers are never reused;
OS-011's slot stays permanently vacant.

Note: **OS-052, OS-053, OS-056 (the 50/100/200 tiers and "changing tiers returns to page 1")
and OS-058 (stitching batches until the tier was full) were explicitly deleted on 2026-11-21**.
After the RustFS field observation exposed that `MaxKeys` counts keys rather than rows, the app
first stitched pages to fill the tier (OS-058), then retreated wholesale to "take them as they
come": one batch always asks for 500 keys, and the UI draws exactly the rows the endpoint
returns (OS-054~057, OS-059~061). Two reasons: one big directory can burn stitching into over
a hundred round trips; and vendors keep different books on "how many keys a directory costs"
(AWS counts one rolled-up entry, RustFS counts the underlying keys) — exact row counts were
never the app's to guarantee. The "page N" sentence retired with the tiers — batches can hold
different row counts, so page numbers cannot be read out. Numbers are never reused; those four
slots stay permanently vacant.

Note: **OS-015 (the 300 MB refusal reading "over the 256 MB we can take in one gulp") was
explicitly deleted on 2026-11-24**. That line pinned the implementation shape of "downloads are
received whole into memory"; once the transport moved into the package's backend process it
writes while receiving, no whole object ever sits in memory, and a ceiling of that kind stopped
being a thing — big objects download as normal (OS-064), and a cut mid-flight leaves no partial
file (OS-063). Numbers are never reused; OS-015's slot stays permanently vacant.
