# airship-reader

## Purpose
The Reader screen: bookshelf and reader, covering EPUB / MOBI.
Books, covers and progress live in the app's own library (its contract is `src/apps/airship-reader/library/specs/library.md`); this booklet only covers what Reader itself draws
and what it hands to the rendering library. The typographic look of real books belongs to `just shot`.

### Requirement: What the shelf lists is that library index
The whole index answers to Reader alone.

#### Scenario: BK-001 The top reads 「Reader」 and the tagline
- **WHEN** Reader opens
- **THEN** one reads 「Reader」 and 「EPUB / MOBI, a library on this machine」
- **AND** the button reads 「Import books」

#### Scenario: BK-002 With the shelf empty the empty-state sentence reads
- **WHEN** the library index holds no book yet
- **THEN** the UI reads 「The shelf is empty. Click Import books at the top right to try adding one.」

#### Scenario: BK-004 A card reads title and author; with no author, the format
- **WHEN** one book has an author and another has an empty author
- **THEN** the first line reads the author's name, the second reads the uppercase format (EPUB)
- **AND** both have no cover, so each card shows a placeholder block topped by the title

#### Scenario: BK-005 Removal asks for confirmation first; answering "no" changes nothing
- **WHEN** a card's 「Remove」 is clicked and the confirm dialog is answered "no"
- **THEN** the question, verbatim, is 「Remove "起风了" from the shelf? The local copy and its cover will be deleted too.」
- **AND** the book is still on the shelf; the index and the library copy are untouched

#### Scenario: BK-006 After confirming, index and files are gone together
- **WHEN** the confirm dialog is answered "yes"
- **THEN** the shelf returns to the empty-state sentence, the index holds zero books, and the book body and cover files are gone from the library

### Requirement: Import hands metadata to the library; unreadable degrades to the file name
Reading metadata and covers is the importer's (Reader's) job; the library only receives what is handed over. A read failure does not count as a failed import.

#### Scenario: BK-007 Importing MOBI: format recorded as mobi, body lands under the library's files/
- **WHEN** `/fake/media/起风了.mobi` is picked and imported
- **THEN** the new book's format is mobi, and title and author come from the metadata the book itself reports
- **AND** the body copy is already under the library's `files/`, and the shelf reads it

#### Scenario: BK-008 Importing EPUB: title, author and cover all come from the book itself
- **WHEN** the book reports title 「书里的标题」, author 「书里的作者」 and a PNG cover
- **THEN** the index entry carries exactly those two strings, and the cover location is `covers/<book id>.png`
- **AND** that cover file exists in the library, and the `<img>` drawn on the card points at its absolute address

#### Scenario: BK-009 A book whose metadata can't be read is imported anyway, file name as title
- **WHEN** a book's metadata cannot be read
- **THEN** it still registers: title is the file name minus its extension, author empty, cover empty
- **AND** the UI never shows "Import failed"

#### Scenario: BK-010 Importing the same book twice adds nothing
- **WHEN** the same file is picked and imported twice in a row
- **THEN** the index holds one entry
- **AND** a differently named small book with different content is a separate entry — dedup keys on size and title

### Requirement: The reader toolbar and font size
The top bar only has back-to-shelf, Contents, font size and the settings entry; the bottom row is the key hints and the section total.

#### Scenario: BK-016 The back icon button in the top bar returns to the shelf when clicked
- **WHEN** the 「Back to shelf」 icon button is clicked in the reader
- **THEN** the UI returns to the shelf and reads 「Import books」

#### Scenario: BK-017 The title goes to the middle of the title bar; the bottom row reads which section and overall progress
- **WHEN** a two-section book is opened
- **THEN** the title bar reads the book title and author
- **AND** the bottom row is 「Arrow keys / Space / Scroll to turn pages · Section 1 of 2」

#### Scenario: BK-018 Font size steps 10% a notch; disabled at the 140% and 80% ends
- **WHEN** A＋ is clicked until the end, then A− until the end
- **THEN** the middle reads 110%; at the top it reads 140% and A＋ becomes disabled
- **AND** at the bottom it reads 80% and A− becomes disabled

#### Scenario: BK-019 A font-size change goes to settings immediately; reopening keeps that value
- **WHEN** A＋ is clicked twice and Reader is then closed and reopened
- **THEN** the font-size value in settings is 1.2
- **AND** the freshly opened reader still reads 120%

#### Scenario: BK-020 With chapters, the Contents button carries the count; clicking a chapter jumps there
- **WHEN** a two-chapter book is opened, Contents is expanded and the second chapter is clicked
- **THEN** the button reads 「Contents 2」, and expanding it shows both chapter names
- **AND** the jump lands on the second chapter's section, and Contents collapses right after

#### Scenario: BK-021 Before any chapter is read, the Contents button is inert
- **WHEN** a book with an empty table of contents is opened (the EPUB path)
- **THEN** 「Contents」 is disabled

### Requirement: What goes out is a read-by-range file
EPUB and MOBI take the same action: wrap range reads into a file and hand it to the rendering library; parsing is its business.

#### Scenario: BK-024 Opening an EPUB hands out a read-by-range file
- **WHEN** an EPUB is opened
- **THEN** what goes out is not laid-out HTML but a file with a name and a size (= the byte count in the index)
- **AND** asking it for just the first four bytes returns exactly those four bytes

#### Scenario: BK-025 The shelf cover image points at that file in the library
- **WHEN** a book has a cover location in the index
- **THEN** the image address drawn on the card starts with `file:///` and points at a file under the library's `covers/`
- **AND** the book without a cover does not draw this image

#### Scenario: BK-032 MOBI takes the same open action as EPUB; title, author and chapters all land
- **WHEN** a MOBI is opened (the 《道德經》 full-text sample built by `code/make-mobi.py`: title page + two books + eighty-one chapters)
- **THEN** the title and author read out, it splits into 84 sections, and every section has content (no empty section)
- **AND** section three is 「第一章」, its body reads 「道，可道也」; section four reads 「天下皆知美之為美」

### Requirement: Resuming lands where you left off; paging writes back to the library index
Use the CFI when there is one, else fall back to the section number; a page turned must reach the disk in time.

#### Scenario: BK-026 If the last progress has a CFI, pass that CFI; only the section number otherwise
- **WHEN** a book whose progress carries `epubcfi(/6/12!)` is reopened
- **THEN** the location passed to the rendering library is exactly that CFI
- **AND** the other book, which only left section number 1, gets 1 passed

#### Scenario: BK-027 Turn a page, go back to the shelf, and the progress is already written into the shared index
- **WHEN** the right-arrow key is pressed once, then the back-to-shelf button is clicked
- **THEN** the index shows this book's progress section number 1 and location string `html/1`

### Requirement: Paging input
Keyboard and wheel both page, but the wheel must fill a notch; a closed book stops taking keys.

#### Scenario: BK-028 Arrow right pages forward, arrow left back, and space counts as forward
- **WHEN** right, left, then space are pressed in order
- **THEN** it paged forward twice and backward once
- **AND** arrow combinations held with Ctrl do not page

#### Scenario: BK-029 A wheel scroll under one notch does not page; a full notch pages once
- **WHEN** a small notch is scrolled first (under budget), then a full notch
- **THEN** the small one did not page; the full-notch one paged once

#### Scenario: BK-030 Close one book, open another; paging only affects the current book
- **WHEN** after paging once you return to the shelf, open another book and press right twice
- **THEN** the current book paged 2 times
- **AND** the already-closed book never paged again

#### Scenario: BK-031 The top bar has no page-turn buttons
- **WHEN** a book is opened and the top bar row is inspected
- **THEN** the UI contains neither 「Previous page」 nor 「Next page」 — paging only works via arrow keys / Space / Scroll
- **AND** what's left in the top bar is all essentials: back to shelf, Contents, font size, settings

### Requirement: The interface speaks Simplified Chinese when asked
Basis: the language machinery is the SDK's (book `lang.md`, LA); this book pins this app's own Chinese wording.
The English sentences above stay what the interface speaks while the language is English; book titles,
author names and the EPUB / MOBI format names are data and never get translated.

#### Scenario: BK-033 switching to 简体中文 turns the shelf Chinese
- **WHEN** 「简体中文」 is chosen on the settings language line opened from the shelf
- **THEN** the title reads 「阅读器」, the tagline reads 「EPUB / MOBI，本机上的书库」 and the button reads 「导入图书」
- **AND** the empty-state sentence reads `书架还是空的。点右上角「导入图书」试着加一本。`

#### Scenario: BK-034 a sentence already on screen re-paints in Chinese after the switch
- **WHEN** picking an unreadable file left the error strip reading "Cannot read file: `<path>`" and the language then switches to Chinese
- **THEN** the strip reads 「无法读取文件：`<path>`」 with the same path, without another click

#### Scenario: BK-035 the language choice is remembered by this app alone
- **WHEN** 「简体中文」 is chosen, then a fresh launch reads the same settings back
- **THEN** this app's settings entry `lang` reads `zh`
- **AND** the first painted shelf reads 「导入图书」; opening settings shows 「简体中文」 on its language line

### Requirement: The settings view lives inside the app
One 「Settings」 entry in the shelf head and one in the reader top bar open the same view; no separate window, no other screen.

#### Scenario: BK-036 the settings view opens from either screen and reads its three lines
- **WHEN** 「Settings」 is clicked on the shelf, and again inside an open book
- **THEN** both times the view shows the language line 「Language」, the theme line 「Theme」 and a version line
- **AND** leaving it returns to where you came: the shelf, or the book still open at its page

#### Scenario: BK-037 the version line reads this app's own version number
- **WHEN** the settings view is opened
- **THEN** the version line reads 「Version <n>」 with exactly the version written in this app's package.json

#### Scenario: BK-038 a theme chosen in settings holds and survives a relaunch
- **WHEN** 「Light」 is first chosen on the theme line, then 「Dark」, and Reader is then relaunched
- **THEN** the whole document goes light and then dark and stays dark
- **AND** the relaunched settings theme line reads 「Dark」 again

---

Retirement note: BK-003 (PDFs in the same index do not enter the Reader shelf) was explicitly deleted on 2026-11-26 — the PDF app
and the library's `pdf` format slot retired together, so the "two entries each filtering their own" layer of the contract no longer holds; the number is not reused.
