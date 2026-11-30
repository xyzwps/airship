# airship-icon

## Purpose
Icon Helper does exactly one thing: "one SVG in, both images out" — `icon.png` (the source image at the
package root) and `icon.ico` (the 7 shell frames). This booklet covers only that user-visible surface —
packaging and installation never convert formats (AGENTS.md machine facts), so "conversion" must happen
inside the app, and whether the app's output is correct is what this booklet settles. Whether the pixels
look good belongs to the screenshot walkthrough (`just check-ui`).

### Requirement: Input is SVG only; if it can't be read, say so
Basis: the upstream of the standard in `docs/apps/icons.md` is one SVG; the window side only learns real
disk paths from dialogs (reading bytes is the bundled backend's job, see architecture §6); whether a
dropped File object yields bytes is Electron behavior — unverifiable means it can't be assumed to work
(AGENTS.md: unsolved stays unsolved).

#### Scenario: IC-001 The first screen reads out all three input routes
- **WHEN** the app opens
- **THEN** the UI reads "Icon Helper" and "Pick an SVG file"
- **AND** the line `Drop a .svg in, press "Pick an SVG file", or paste the source into the box below.` is readable

#### Scenario: IC-002 Without a `<svg>` root tag it's refused at the door
- **WHEN** a text without a `<svg>` root tag is pasted into the box
- **THEN** the error strip reads verbatim "That's not an SVG: there's no <svg> root tag."
- **AND** the preview cell still reads "Nothing to preview yet"

#### Scenario: IC-003 After picking a file, the source line reads out its name
- **WHEN** a well-formed `.svg` is chosen
- **THEN** the UI reads "Source: demo.svg"
- **AND** the preview row shows six sizes: 15 / 16 / 32 / 64 / 128 / 256

#### Scenario: IC-004 Cancelling the picker changes nothing
- **WHEN** "Pick an SVG file" is pressed and the file dialog is cancelled
- **THEN** the error strip reads "No file was picked; nothing changed."
- **AND** the source line still reads "Source: none yet"

#### Scenario: IC-005 When the dropped file yields no bytes, point back to a legal route
- **WHEN** a file with empty content is dropped in
- **THEN** the error strip reads verbatim `The dropped file gave no bytes (the File object in this window is only a label). Use "Pick an SVG file" instead, or paste the source into the box below.`
- **AND** it is not silently treated as never happening

#### Scenario: IC-022 When the picked file can't be read, the original sentence is speakable
- **WHEN** the file dialog hands back a path the disk can't read (moved away right after picking, or a directory was picked)
- **THEN** the error strip reads verbatim "That SVG couldn't be read (it's off disk now, or it's a directory)."
- **AND** the source line still reads "Source: none yet"

### Requirement: The original ratio comes from the numbers the SVG itself wrote
Basis: with no usable width/height on the root tag the image draws into a 300×150 default box and a
square squashes into a horizontal bar — so measure the ratio first, then pin the root tag's
width/height to those numbers; when they can't be measured, fall back to a square and say so, rather
than letting the user think something was lost.

#### Scenario: IC-006 With a viewBox, read the viewBox
- **WHEN** the pasted SVG says `viewBox="0 0 24 24"`
- **THEN** the status line reads "Original ratio 24 : 24 (from viewBox)"

#### Scenario: IC-007 Root-tag width/height alone also counts, `px` suffixes too
- **WHEN** the pasted SVG has no viewBox and the root tag says `width="96px" height="64px"`
- **THEN** the status line reads "Original ratio 96 : 64 (from the root tag's width/height)"

#### Scenario: IC-008 With neither present, fall back to a square and say so
- **WHEN** the pasted SVG only says `<svg xmlns="…">`
- **THEN** the status line reads "This SVG has no viewBox and no numeric width/height; output as a 100 × 100 square."

### Requirement: The icon.png produced is a square image
Basis: the standard accepts exactly one PNG at the package root; the side length comes from the author,
and a square canvas letterboxes with transparency (contain) — no cropping, no stretching.

#### Scenario: IC-009 After choosing a target, what reads back from disk starts with the PNG signature
- **WHEN** the side is set to 512, "Make icon.png" is pressed, and a target is given
- **THEN** the bytes at that path start with `137 80 78 71 13 10 26 10`
- **AND** the status line reads "icon.png written to" (followed by that path)

#### Scenario: IC-010 A side length out of range renders nothing
- **WHEN** the side is set to 4 and "Make icon.png" is pressed
- **THEN** the error strip reads verbatim "PNG side length must be between 8 and 1024 px."
- **AND** not one byte lands on the volume along that path

#### Scenario: IC-011 Cancelling the target means no file
- **WHEN** "Make icon.ico (7 frames)" is pressed and the target dialog is cancelled
- **THEN** the error strip reads "No save target picked; the file was not written."
- **AND** nothing at that path can be read from the volume

### Requirement: The icon.ico produced is the standard's 7 frames
Basis: the standard's shape came from measuring the 12 real icos in-repo (`docs/apps/icons.md`: 7 frames
ascending, 32-bit each, PNG inside, 256 written as 0 in the directory, planes 0); right after assembly the
same read-back function self-checks, and the UI speaks from the directory it read back.

#### Scenario: IC-012 After writing, the directory reads back from disk: 7 frames ascending, each a 32-bit PNG
- **WHEN** a good SVG is given, "Make icon.ico (7 frames)" is pressed, and a target is given
- **THEN** the bytes at that path read back 7 directory entries, sizes 16 / 24 / 32 / 48 / 64 / 128 / 256 in order
- **AND** every entry has bit depth 32 and its frame starts with the PNG signature

#### Scenario: IC-013 The status line reads out the actual frame list and size
- **WHEN** the save above succeeds
- **THEN** the status line reads "16/24/32/48/64/128/256, 32-bit PNG per frame"

#### Scenario: IC-014 With zero frames, no file comes out
- **WHEN** an empty list is fed to the ico assembler
- **THEN** it says "An ico needs at least one frame."

#### Scenario: IC-015 Only one frame per size is allowed
- **WHEN** two 32 px frames are fed to the ico assembler
- **THEN** it says "Only one frame per size: 32 appears twice"

#### Scenario: IC-016 A non-PNG frame names which frame number
- **WHEN** the first frame's bytes are a JPEG
- **THEN** it says "Frame 1 (32 px) is not a PNG"

#### Scenario: IC-017 A directory size disagreeing with the image is refused
- **WHEN** 32 px is declared but a 16 × 16 PNG is stuffed in
- **THEN** it says "Frame 1 claims 32 px but the image itself is 16 × 16"

#### Scenario: IC-018 A frame size out of bounds reports the number received
- **WHEN** one 300 px frame is fed to the ico assembler
- **THEN** it says "Frame size must be between 1 and 256 px, got 300"

#### Scenario: IC-019 A file whose header doesn't match is not read as an ico
- **WHEN** bytes whose header fields are not `0,0,1,0` are fed to the directory reader
- **THEN** it says "This isn't an ico: the reserved bytes or type don't match (an icon should be 0,0,1,0)."

### Requirement: SVGs that can't be drawn get plain speech, never a silent white image
Basis: SVGs containing `foreignObject` or external references taint the canvas, and the browser refuses
to yield pixels (`toBlob` fails outright); an unclosed root tag makes the image itself fail to load.
Both must be named, or the user gets a transparent square and blames their own artwork.

#### Scenario: IC-020 When the canvas won't hand over pixels, the original sentence is read
- **WHEN** an SVG containing `<foreignObject>` is drawn and "Make icon.png" is pressed
- **THEN** the error strip reads verbatim "Can't draw this SVG: it contains foreignObject or external references, and the browser won't give up its pixels."
- **AND** nothing at the target path can be read from the volume

#### Scenario: IC-021 When the SVG won't load, the original sentence is read
- **WHEN** an SVG with an unclosed root tag is drawn and the load fails
- **THEN** the error strip reads verbatim "This SVG won't load: the root tag is unclosed, or the syntax is broken."

### Requirement: the interface speaks Simplified Chinese when asked
Basis: the language machinery is the SDK's (book `lang.md`, LA); this app's book pins its own Chinese wording.
The English sentences above stay what the interface speaks while the language is English.

#### Scenario: IC-023 switching to 简体中文 turns the whole first screen Chinese
- **WHEN** the language switcher is set to 「简体中文」
- **THEN** the button reads 「选择 SVG 文件」 and the status line reads 「来源：暂无」
- **AND** the note reads `把 .svg 拖进来、按「选择 SVG 文件」，或把源码粘贴到下面的输入框。`

#### Scenario: IC-024 a sentence already on screen re-paints in Chinese after the switch
- **WHEN** a cancelled picker left "No file was picked; nothing changed." and the language then switches to Chinese
- **THEN** the error strip reads 「没有选择文件；什么都没变。」 without another click

#### Scenario: IC-025 pure-module sentences are translated at display time too
- **WHEN** the language is Chinese and a 4 px side is pressed, then an SVG with `<foreignObject>` is drawn
- **THEN** the error strip reads 「PNG 边长需在 8 与 1024 px 之间。」, then 「画不了这个 SVG：它包含 foreignObject 或外部引用，浏览器不肯交出像素。」

#### Scenario: IC-026 the language choice is remembered by this app alone
- **WHEN** 「简体中文」 is chosen, then a fresh launch reads the same settings back
- **THEN** this app's settings entry `lang` reads `zh`, and the first painted status line is the Chinese one

### Requirement: Settings is a view inside the same window
Basis: one app one window (AGENTS.md); language, theme and the app's own version sit behind one
Settings entry in the head row. The version line reads the version this app's package declares —
a number copied into the interface would go stale on the next release.

#### Scenario: IC-027 "Settings" opens the view; its lines read in both languages and "Back" returns
- **WHEN** "Settings" is pressed in the head row
- **THEN** the lines "Language", "Theme" and "Back" are readable, and a version line is present
- **AND** after switching to 「简体中文」 the same view reads 「主题」 and 「返回」
- **AND** pressing "Back" brings the main view back ("Pick an SVG file" is readable again)

#### Scenario: IC-028 the version line reads the version the app's package declares
- **WHEN** the settings view is open
- **THEN** the line reads "Version " followed by exactly the version this app's package declares
- **AND** nowhere else on screen does a second copy of that number appear

#### Scenario: IC-029 choosing Dark paints the document dark, and the choice survives a relaunch
- **WHEN** "Dark" is chosen on the theme line
- **THEN** the document is painted dark (its theme attribute reads `dark`)
- **AND** a fresh launch against the same settings paints dark without another click
