# library

## Purpose
The library Reader manages: the book index, import dedup, cover locations, reading progress.
Data lands under `library/` in Reader's own data directory (`~\.airship\data\airship-reader\library\`); the whole index answers to this one entry.
Whoever extracts metadata and covers is the app's own business; the library only stores and indexes.

### Requirement: The index file carries its own version; on mismatch, say what to do
No silent migration, no compatibility fields: migration code is long-term debt, not worth carrying in the self-use stage.

#### Scenario: LB-001 While the library is still empty the read yields an empty list
- **WHEN** `library.json` does not exist in the library directory yet
- **THEN** an empty list comes back with no error — first use and just-wiped look identical

#### Scenario: LB-002 A v2 index is read back as-is
- **WHEN** the index file carries `version: 2` and a few books
- **THEN** every book reads back with id, title, author, format, body location, cover location, size, progress and extras
- **AND** the file on disk has `version` 2

#### Scenario: LB-003 A version mismatch names the file to delete
- **WHEN** the index file says `version` 1
- **THEN** no books are read, and the raw error starts with 「Library index is v1, but this package only accepts v2.」
- **AND** the same sentence contains 「Delete ~/.airship/data/airship-reader/library/library.json」 and 「the book files and covers are untouched」
- **AND** an index with no `version` written is refused the same way, reading out 「Library index is v?, but this package only accepts v2.」

#### Scenario: LB-004 When books is not a list, a separate error is raised
- **WHEN** the index file is valid JSON but `books` is an object or missing
- **THEN** the raw error is 「Library index has an invalid format」, not mixed up with the version-mismatch sentence

### Requirement: Dedup happens before copying
Re-importing the same file must not leave two copies in the library;
dedup must precede the copy, otherwise copy-then-delete leaves an undeletable orphan copy on Windows.

#### Scenario: LB-005 Size and title both matching counts as the same book
- **WHEN** the imported file's size and title both match an existing record
- **THEN** that existing record is returned (same id) and the index does not grow
- **AND** no second body copy appears in the library

#### Scenario: LB-006 Only the size matching is not the same book
- **WHEN** the imported file has the same size as some book but a different title
- **THEN** it registers as a new book with its own id and body copy

#### Scenario: LB-007 A new book sorts first, its body lands at files/<book id>.<extension>
- **WHEN** `/某处/书名.epub` imports successfully
- **THEN** it is at the front of the book list and the record's body location is `files/<id>.epub`
- **AND** at that location in the library there really is a copy byte-identical to the source, and deleting the source afterwards does not affect reading

### Requirement: Covers are handed in by the importer
The library binds to no rendering library: whoever imports hands over the cover bytes; either importer may go first.

#### Scenario: LB-008 Give cover bytes and they are stored; give none and the import still succeeds
- **WHEN** one import carries cover bytes and another carries none
- **THEN** the first gets cover location `covers/<id>.<extension>` with the file present; the second's cover location is empty
- **AND** both register — no cover is not a reason for import failure

#### Scenario: LB-009 A cover address given to an image actually renders
- **WHEN** a book has a cover and the UI puts its cover address into an `<img>`
- **THEN** what comes back is an image source the runtime's UI permits loading (one of the schemes listed under `img-src` in the app-window policy), so the shelf draws it instead of a broken image
- **AND** the book without a cover gets an empty value, not an address pointing at nothing

### Requirement: Deletion clears the index and the files together
One fewer book on the shelf means one fewer book on disk; leaving copies means making the user hunt the directory down themselves.

#### Scenario: LB-010 Deleting a book removes its body and cover together
- **WHEN** a book with a cover is deleted from the index
- **THEN** the id is gone from the index and its two files under `files/` and `covers/` no longer exist
- **AND** no other book's record or file is touched

#### Scenario: LB-011 Deleting an unregistered book id changes nothing
- **WHEN** an id that is not in the index is passed to remove
- **THEN** the index count is unchanged, no file in the library is lost, and no error is raised

### Requirement: Progress and extras both live on the record
Resuming relies on `cfi`; without it, fall back to section number plus in-section fraction;
each book's extras are an open key-value map — no dedicated field for any one format (otherwise this package starts speaking for one app).

#### Scenario: LB-012 The four progress fields survive a write-read round trip
- **WHEN** a book is given section 3, fraction 0.25, a CFI and an update time
- **THEN** re-reading yields the same four fields as written
- **AND** writing an empty progress again makes the book's progress unreadable

#### Scenario: LB-014 Extras keep their keys apart, without interfering
- **WHEN** one book stores `pages` and another stores its own set of keys
- **THEN** each book's own keys read back, and the index has no top-level field dedicated to one format
- **AND** updating one book's progress does not alter the other's extras

#### Scenario: LB-015 Two imports in a row: the later one does not swallow the earlier one
- **WHEN** the next book is imported as soon as the previous one finished registering
- **THEN** both books are in the index, and what lands on disk is one complete parseable JSON
- **AND** the two writes queue behind each other, so at no moment does a read see a half-written file

---

Retirement note: LB-013 (progress written by Reader, read identically by PDF) was explicitly deleted on 2026-11-26 — the PDF app
retired together with the `pdf` format slot, and the "two entries reading one index" layer no longer has a second consumer. The number is not reused.
