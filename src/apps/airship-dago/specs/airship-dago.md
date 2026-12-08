# airship-dago

## Purpose
Dago: daily to-dos — just check them off. Data lives in the app's own directory, export files
cross-read with the mobile app, and the tray shows how many were checked off today. The UI copy
speaks English or Simplified Chinese, picked per app by the SDK's language machinery; the mobile
app it interoperates with still speaks Chinese (`app: 打勾勾`).

### Requirement: Local data only answers to its own shape
Local files are `{ version: 1, tasks: [...] }`; a wrong shape is reported as wrong — no guessing, no silent wipe.

#### Scenario: DG-001 With no record file yet the read yields an empty list and the UI shows its empty state
- **WHEN** the app data directory has no record file yet and Dago opens
- **THEN** an empty list is loaded and the UI reads "Nothing here yet. Write one above and press Enter."
- **AND** no error text appears anywhere

#### Scenario: DG-002 A non-list tasks field surfaces the error wording verbatim
- **WHEN** the local file holds a shape like `"tasks": {"a": 1}` and Dago opens
- **THEN** the UI reads "Load failed: local data format is invalid"
- **AND** the original file stays on disk untouched

#### Scenario: DG-003 Records that don't look like to-dos are dropped, the plausible ones kept
- **WHEN** the local file holds four records, two with missing fields or wrong field types
- **THEN** the UI lists only the two well-formed ones ("买菜", "回电话"); the other two neither appear nor raise an error

### Requirement: Export and import cross-read with the mobile app
The export file carries the literal `app: 打勾勾` and exactly those four fields; import normalizes with the same rules.

#### Scenario: DG-004 The exported file verbatim carries app: 打勾勾 and the four fields
- **WHEN** "Export to file" is pressed in the data panel and a location is chosen
- **THEN** that file has only the keys `app` / `version` / `exportedAt` / `tasks`, `app` is "打勾勾", `version` is 1
- **AND** `exportedAt` is a timestamp and `tasks` carries the current records
- **AND** the UI replies "Exported: 打勾勾.json"

#### Scenario: DG-005 No location chosen means nothing is written
- **WHEN** "Export to file" is pressed but no location is chosen in the save dialog
- **THEN** no new file appears outside the data directory and the UI never says "Exported:"

#### Scenario: DG-006 Both a bare array and {tasks: [...]} are accepted
- **WHEN** a bare array and an object with a `tasks` field are each normalized
- **THEN** both yield the same to-do list — the mobile app has shipped both shapes

#### Scenario: DG-007 Malformed and empty-title entries are skipped; if all are skipped, say nothing is importable
- **WHEN** the imported content mixes empty titles, missing fields, and non-object entries
- **THEN** only the well-formed entry survives, with surrounding spaces trimmed from its title
- **AND** when nothing survives, "no importable to-dos in the file" is thrown

#### Scenario: DG-008 Not Dago JSON? Say clearly that it isn't
- **WHEN** the picked file is some other JSON (or not an object at all)
- **THEN** the thrown reason is verbatim "this file is not Dago JSON data"

#### Scenario: DG-009 Missing or clashing ids are re-stamped; not one record is lost
- **WHEN** of four imported records two share an id and one has an empty id
- **THEN** all four get in, and the four ids are pairwise distinct and all non-empty

#### Scenario: DG-010 Import appends, and freshly imported records come first
- **WHEN** an app with existing records imports two records from the phone build
- **THEN** the local file holds three, ordered "从手机来的", "另一条手机来的", "原有的一条"
- **AND** the UI replies "Imported 2 tasks"

### Requirement: Today counts as today
A new day is judged by the local calendar day; the header line counts only today's check-offs, with the total record count as denominator.

#### Scenario: DG-011 Checking writes a completion time; unchecking erases it without history
- **WHEN** one item is checked off, then unchecked again
- **THEN** on check-off the local file gives that item a completion timestamp and the "Done" section gains it
- **AND** after unchecking, the completion time returns to empty and the "Done" section disappears from the UI

#### Scenario: DG-012 The header counts only today's check-offs over the total record count
- **WHEN** three records: one checked off today, one yesterday, one still open
- **THEN** the header reads "Today 1 / 3"
- **AND** all three were created three days ago — unrelated to the count of done ones

#### Scenario: DG-013 Past midnight starts a new day; last night's late check-off doesn't count today
- **WHEN** judging whether a local timestamp is today: 00:05 and 23:55 today are, 23:55 yesterday and 00:05 tomorrow are not
- **THEN** the item checked off late last night does not count in today's tally, yet still appears in the "Done" section
- **AND** the header reads "Today 0 / 1"

#### Scenario: DG-014 Each row reads its created and completed times; today's entries show only the clock
- **WHEN** an item was created the day before yesterday and completed today at 09:06
- **THEN** its row reads a cross-day stamp like "Nov 6 08:05 added"
- **AND** the part that happened today shows only the clock: "· 09:06 done"

### Requirement: By default the UI only talks about today
Two list sections, one encouragement line, one input box — nothing else takes space.

#### Scenario: DG-015 Typing one item and Enter puts it on the list, and the UI reads it back
- **WHEN** "给妈妈回电话" is typed into the input box and Enter is pressed
- **THEN** the item appears in the "To do" section with count 1, and the local file holds it too

#### Scenario: DG-016 To-do and Done each carry a count; an empty section doesn't appear
- **WHEN** two open tasks plus one done; then a dataset with a single open task
- **THEN** the former reads both sections "To do 2" and "Done 1"
- **AND** the latter shows no "Done" section at all — not an empty one

#### Scenario: DG-017 The encouragement line opens to editing; the change lands in settings
- **WHEN** the default "One thing at a time, no rush." is clicked, changed to "先做最难的那件" and saved
- **THEN** the header speaks the changed line and the settings store holds exactly that line
- **AND** the background entry stays empty, not changed along the way

#### Scenario: DG-018 Deletion asks first, quoting the title verbatim; declining changes nothing
- **WHEN** "Delete" is pressed on some record
- **THEN** the question is verbatim `Delete "买菜"? The created and completed times go with it.`
- **AND** answering "no" leaves the record in the local file; answering "yes" removes it from both the UI and the file

#### Scenario: DG-019 With nothing typed, the Add button can't be pressed
- **WHEN** the input box is empty or holds only spaces
- **THEN** "Add" is disabled, and becomes clickable only after real text is typed
- **AND** after clicking, the input clears and exactly one item is added to the list

### Requirement: The tray carries today's number
The tray replaces the mobile home-screen widget: the number is today's check-off count.

#### Scenario: DG-020 The tray tooltip reads out today's check-offs and the total
- **WHEN** Dago is open with two records, one checked off today
- **THEN** the tooltip handed to the runtime is verbatim "Dago · 1 checked off today, 2 total"
- **AND** the icon is an image rendered on the renderer side and passed up; clicking recalls the window

#### Scenario: DG-021 One more check-off and the tray number ticks up with it
- **WHEN** another item is checked off in the UI
- **THEN** the tooltip becomes "Dago · 2 checked off today, 2 total"

#### Scenario: DG-022 Closing Dago's window tears the tray entry down with it
- **WHEN** Dago's window is closed
- **THEN** the tray state on the runtime side is cleared; the icon no longer holds its spot

### Requirement: The interface speaks Simplified Chinese when asked
Basis: the language machinery is the SDK's (book `lang.md`, LA); this app's book pins its own Chinese
wording. The English sentences above stay what the interface speaks while the language is English.

#### Scenario: DG-023 switching to 简体中文 turns the whole first screen Chinese
- **WHEN** the language switcher is set to 「简体中文」
- **THEN** the add button reads 「添加」, the data button reads 「数据」
- **AND** the empty state reads 「还没有待办。在上面写一条，按回车。」

#### Scenario: DG-024 a notice already on screen re-paints in Chinese after the switch
- **WHEN** "Imported 2 tasks" sits on screen and the language then switches to Chinese
- **THEN** the notice reads 「导入了 2 条待办」 without another click

#### Scenario: DG-025 the date line and the row stamps follow the language
- **WHEN** the language is Chinese
- **THEN** the header date line reads like "11月6日 · 周五"
- **AND** a cross-day row stamp reads like "11月4日 08:05 添加 · 09:06 完成"

#### Scenario: DG-026 the language choice is remembered by this app alone
- **WHEN** 「简体中文」 is chosen, then a fresh launch reads the same settings back
- **THEN** this app's settings entry `lang` reads `zh`, and the first painted count line is the Chinese one

#### Scenario: DG-027 the tray tooltip follows the language
- **WHEN** the language switches to Chinese while one of two tasks is checked off today
- **THEN** the tooltip handed to the runtime reads verbatim 「Dago · 今天已勾 1 项，共 2 项」 without another click

### Requirement: Settings live in an in-app view
One header button opens a card holding the language switcher, the theme choice and the app version; nothing leaves the window.

#### Scenario: DG-028 "Settings" opens the view with its language, theme and version lines
- **WHEN** "Settings" is pressed in the header
- **THEN** the view reads the lines "Language", "Theme" and "Version ⟨this app's version⟩", and offers "Back"
- **AND** after switching to 「简体中文」 and reopening, the same view reads 「语言」「主题」「版本 ⟨…⟩」 and offers 「返回」

#### Scenario: DG-029 the version line reads this app's own version, nothing else
- **WHEN** the settings view is open
- **THEN** the version line reads "Version " followed verbatim by the `version` field of this app's package.json
- **AND** the same number appears nowhere else on screen

#### Scenario: DG-030 choosing Dark there leaves the document dark and survives relaunch
- **WHEN** "Dark" is picked in the settings view's theme line
- **THEN** the document goes dark at once, and the theme choice is written to this app's settings
- **AND** a fresh launch reading back the same settings paints dark again

### Requirement: the title bar is this app's own strip
Dago takes the strip over from the host (SH-037): the mark, the name and the window keys are drawn in this app's tree.

#### Scenario: DG-031 the strip reads this app's name and its keys answer to the window
- **WHEN** Dago opens
- **THEN** the strip on top reads "Dago" beside the app's own mark, and no host title bar is on screen
- **AND** "Minimize" and "Close" are readable there; pressing one hands that action to the window
