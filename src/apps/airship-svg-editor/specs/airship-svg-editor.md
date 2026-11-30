# airship-svg-editor

## Purpose
Albedo covers "draw one SVG, edit it back, hand it out": how the shapes and the path command stack on
the canvas change, how to get back a broken edit, when it lands on this machine, what the thing handed
out looks like, and which sentences are read on the Chinese side and on the English side.
Look and feel (palette, corner radii, whether the handles are pretty) is not here — that is the
`just shot` screenshots' business.
The single source of truth for the wording inside this booklet is `i18n.ts`; every sentence quoted here
has to be readable on screen exactly as quoted.

### Requirement: first start-up gives an undoable example, not an empty page
Basis: opening it on a fresh machine should already show "what this thing can draw"; the example does not
count as user data before the first real edit.

#### Scenario: AL-001 the first start-up shows three sample shapes on the canvas
- **WHEN** Albedo is opened on a machine that never stored a document
- **THEN** the status bar reads 「3 个图形」 and the layer count reads 「03」
- **AND** the first row of the layer list reads 「贝塞尔曲线 1」 (topmost)

#### Scenario: AL-002 the first edit lands in the data area and reopening keeps it
- **WHEN** a rectangle is added to the example canvas, autosave runs to the end, then the app is closed and reopened
- **THEN** the canvas still holds those four shapes and the layer count reads 「04」
- **AND** the save-state light reads 「已保存」

### Requirement: autosave goes through `api.settings` and the state light tells the truth
Basis: the package is self-contained — the document is stored in this app's namespace (`api.settings`);
there is no localStorage that "only another browser has" anymore.

#### Scenario: AL-003 after a change it reads 「保存中…」 first and then 「已保存」
- **WHEN** a rectangle is added
- **THEN** the save state first reads 「保存中…」 and about 320 ms later switches to 「已保存」

#### Scenario: AL-004 a failed save only changes the light: no dialog, no retry
- **WHEN** persisting throws (for instance the data area cannot be written)
- **THEN** the save state reads 「未保存」 in its error state and no error dialog appears on screen
- **AND** the next change tries again

### Requirement: the canvas has no name
Basis: one canvas is the autosaved current draft; it needs neither a name nor lookup by name — the name
box, the `Doc.name` field, the name in the middle of the title bar, the `<title>` inside the export and the
default file name derived from it all retired together (2026-11-07, AL-030 deleted along with them).
A name left over in an old save is ignored when read, not migrated.

#### Scenario: AL-056 no name box in the top bar, and the title bar middle is never written
- **WHEN** Albedo is opened and a rectangle is added
- **THEN** the top bar does not read 「未命名画布」 and there is no name input anywhere on screen
- **AND** the title in the middle of the title bar was never written (no application-provided title can be read)

### Requirement: history is granular at "one action"
Basis: whole document snapshots go onto the stack (ceiling 70 entries); one drag, one run of consecutive
typing and one key press each count as one entry.

#### Scenario: AL-005 a delete can be undone, and the undo says so
- **WHEN** 「矩形 1」 is deleted and undo is clicked
- **THEN** the toast first reads 「已删除矩形 1」, then 「已撤销」 after undoing, and the layer row is back

#### Scenario: AL-006 with nothing left to undo that button does nothing
- **WHEN** the app has just been opened and no change was made yet
- **THEN** the undo button is in its disabled state

#### Scenario: AL-007 every arrow key press is one history entry
- **WHEN** a selected rectangle gets two down-arrow presses and then two undos
- **THEN** its y on the canvas is back to the value before the first press (each press moved it 1 unit)

#### Scenario: AL-008 editing the same numeric field repeatedly produces one history entry
- **WHEN** several values are typed into the W input with pauses longer than 650 ms, then undo is pressed once
- **THEN** that single undo returns to the width from before this run of typing (it does not land on some middle value)

### Requirement: adding shapes takes per-type defaults and cascades the position
Basis: clicking the same button twice should not stack two shapes onto the same pixels; the defaults keep
the single-file version's constants.

#### Scenario: AL-009 clicking 「矩形」 adds the first rectangle
- **WHEN** the insert rail's 「矩形」 is clicked on an empty canvas
- **THEN** the toast reads 「已添加矩形 1」 and the canvas gains a rect filled with #f2c75c
- **AND** the layer count reads 「01」

#### Scenario: AL-010 shortcuts only apply when focus is not inside an input
- **WHEN** R is pressed while focus is inside the inspector's X input, then focus moves away and R is pressed again
- **THEN** the first press leaves the shape count alone and the second adds a rectangle

### Requirement: paths are edited as a command stack
Basis: the command stack is this app's core data; the start command cannot be deleted, closing is allowed
exactly once, and a line segment is the precondition for closing.

#### Scenario: AL-011 the start command cannot be deleted
- **WHEN** a path is selected and its command cards are listed
- **THEN** the first card's delete button is disabled and its hover note reads 「起点命令不可删除」

#### Scenario: AL-012 closing is refused while there is no line segment
- **WHEN** 「闭合」 is clicked on a path that only has its start M
- **THEN** the toast reads 「至少需要一条线段才能闭合」 and the command count does not change

#### Scenario: AL-013 a path that is already closed cannot be closed again
- **WHEN** 「闭合」 is clicked again on a command stack that already has a Z
- **THEN** the toast reads 「路径已经闭合」

#### Scenario: AL-014 the command stack preview and the canvas use the same string
- **WHEN** a path is selected
- **THEN** the text of the inspector's path d preview equals the d attribute of the canvas path element, character for character
- **AND** changing any coordinate number moves both together

#### Scenario: AL-015 copying path d into the clipboard
- **WHEN** a selected path uses 「复制 path d」
- **THEN** the clipboard holds that very d string and the toast reads 「path d 已复制」

### Requirement: the draggable points on the overlay can actually be grabbed
Basis: the overlay as a whole refuses the mouse (otherwise the selection frame would block shape clicks), so
every point that must take a press declares that it takes the mouse — miss one and pressing there grabs the
shape underneath instead: "reshape" silently becomes "move" (the 2026-11-08 repack dropped this batch of
declarations and every handle stopped working).

#### Scenario: AL-057 dragging a corner handle changes the shape size
- **WHEN** a 200 × 120 rectangle is selected and its lower-right handle is pressed, dragged 50 right and 30 down, then released
- **THEN** the inspector's width field reads 「250」 and the height field 「150」, and the canvas rect's width and height are 250 and 150

#### Scenario: AL-058 one handle drag leaves exactly one history entry
- **WHEN** undo is clicked after one corner-handle drag
- **THEN** the width and height fields are back to 「200」 and 「120」, and the toast reads 「已撤销」

#### Scenario: AL-059 each draggable point on the overlay claims its own mouse behaviour
- **WHEN** a shape is selected, path node editing is entered, or the underlay enters adjust mode, and a handle point is pressed
- **THEN** what gets grabbed is the draggable point itself: the eight-direction handles, anchors, control points, the underlay body and the underlay corners all take the mouse
- **AND** the dashed frame, the size label, the control arms and the underlay border refuse the mouse (a press there falls through to the shape below)

#### Scenario: AL-060 dragging a path control point changes the curve
- **WHEN** a path whose `Q` control point is at (150, 50) is selected, and the control point is pressed, dragged 40 right and 25 down, then released
- **THEN** that segment in the command stack reads x1 「190」 and y1 「75」
- **AND** the inspector's path d preview and the canvas path's d stay equal character for character

### Requirement: whatever the inspector changes is on the canvas immediately
Basis: the numeric convention is two decimals; style rows appear per shape type (a line has no fill to change).

#### Scenario: AL-016 editing the width field repaints and saves immediately
- **WHEN** a rectangle's W goes from 240 to 300 and focus moves away
- **THEN** the canvas rect's width reads 300 and the same shape's w is 300 in the persisted document

#### Scenario: AL-017 the fill can be set to none
- **WHEN** a selected rectangle's fill row gets the 「无」 button
- **THEN** the canvas rect's fill reads none and that 「无」 button shows the selected state

#### Scenario: AL-018 a line gets no fill row
- **WHEN** a line is selected
- **THEN** the inspector's style area does not read the 「填充」 label, only 「描边」

#### Scenario: AL-019 changing the side count regenerates a polygon about its centre
- **WHEN** a pentagon's side count becomes 7
- **THEN** the toast reads 「多边形已改为 7 边」 and the vertex area shows 7 rows (P1…P7)

### Requirement: the layer list reads top-down, and order changes only by dragging
Basis: first row = topmost layer = the document's last shape. The row's 「上移一层」 and 「下移一层」 buttons
retired on 2026-11-07 (AL-021 deleted along with them): dragging already reaches any position, and two
buttons that move one step take space without adding anything beyond "disabled at the boundary".
Reordering therefore has exactly one road: a drag, one history entry per drag.

#### Scenario: AL-020 the first row is the topmost layer
- **WHEN** a rectangle and then an ellipse are added
- **THEN** the first layer row reads 「椭圆 1」 and the second 「矩形 1」

#### Scenario: AL-022 the delete on a layer row deletes only that row
- **WHEN** with two layers the delete on the first row is clicked
- **THEN** the toast reads 「已删除椭圆 1」 and the layer count reads 「01」

#### Scenario: AL-053 dragging one row below another swaps the two and it can be undone
- **WHEN** with two layers the first row is dragged onto the second and released
- **THEN** the first row now reads 「矩形 1」 and the second 「椭圆 1」, and the shape count is still 2
- **AND** one undo returns to 「椭圆 1」 「矩形 1」

### Requirement: hiding is a view-time clear-out, not a deletion
Basis: the eye button only changes whether the canvas paints the shape and whether it can be clicked; document
data, shape count, layer count and export content are untouched by it — the SVG and PNG handed out still paint
it, and the exported bytes do not change because of a hide.

#### Scenario: AL-054 a hidden shape is not painted and that button switches to the show-layer wording
- **WHEN** with two layers the eye button on the first row is clicked
- **THEN** that shape cannot be read on the canvas, the layer count still reads 「02」 and the status bar still reads 「2 个图形」
- **AND** the button's hover note reads 「显示图层」, and clicking again brings it back onto the canvas

#### Scenario: AL-055 a hidden shape still goes into the export and the string stays byte-for-byte the same
- **WHEN** a rect with `stroke-dasharray="4 2"` is imported, exported once, then hidden and exported again
- **THEN** the two export strings are equal character for character, and both contain that rect with `stroke-dasharray="4 2"`

### Requirement: multi-selection, alignment and booleans speak about the selection
Basis: single-selection alignment references the canvas, multi-selection references the union of the selection;
booleans fold in layer order and open paths are computed as closed regions.

#### Scenario: AL-023 the multi-selection inspector states the count and the operations
- **WHEN** two shapes are selected
- **THEN** the inspector title reads 「2 个图形」, and the union/difference/intersection/exclude buttons plus six alignment buttons appear

#### Scenario: AL-024 left align pulls everything in the selection onto one x
- **WHEN** two rectangles with different x are both selected and 「左对齐」 is clicked
- **THEN** the two rect elements on the canvas have equal x and the toast reads 「左对齐」

#### Scenario: AL-025 distributing fewer than three shapes does nothing
- **WHEN** only two shapes are selected
- **THEN** both the horizontal and the vertical even-distribution buttons are disabled

#### Scenario: AL-026 intersect merges two shapes into a single path
- **WHEN** two overlapping rectangles are fully selected and 「交集」 is clicked
- **THEN** there is one shape fewer than before, the new shape is a path, and the toast reads 「已生成交集」
- **AND** its fill follows the topmost style in the selection

#### Scenario: AL-027 when no area comes out it says there is no result
- **WHEN** a difference is taken between two shapes that do not overlap
- **THEN** the toast reads 「运算结果为空」 and the shape count is unchanged

#### Scenario: AL-028 a line refuses to play with booleans
- **WHEN** the selection contains a line
- **THEN** all four boolean buttons are disabled

### Requirement: what gets handed out has a specification
Basis: export = pick the destination in a dialog + write to disk, copy = the clipboard;
text must be outlined before it may leave this machine; an untouched imported element keeps even its attribute
order. PNG and SVG hand out the same content (the same font gate, neither background nor underlay inside), with
only one extra rasterization step for the bitmap.
The canvas has no name: the exported string carries no `<title>`, and the save-as default name is fixed to
`albedo.svg` / `albedo.png`; the real name is typed by the user in the dialog.

#### Scenario: AL-029 export goes through the system save dialog and writes the string in
- **WHEN** the canvas holds one rectangle, 「导出 SVG」 is used and a path is picked in the dialog
- **THEN** that file starts with `<?xml version="1.0" encoding="UTF-8"?>`, contains `<svg` and that rect, and the whole string carries no `<title>`
- **AND** the toast reads 「SVG 已导出」

#### Scenario: AL-031 a text layer without a chosen font blocks the export
- **WHEN** the canvas has a text shape with fontFamily unspecified and 「导出 SVG」 is used
- **THEN** no file is written and the toast reads 「文字层「{名字}」还没有选择字体，导出前请先指定」

#### Scenario: AL-032 copying the SVG into the clipboard
- **WHEN** 「复制 SVG」 is used
- **THEN** the clipboard content starts with `<?xml` and the toast reads 「SVG 代码已复制」

#### Scenario: AL-033 neither the canvas background nor the underlay is exported
- **WHEN** the background becomes #00ff00, an underlay is imported, and an empty canvas is exported
- **THEN** the exported string contains neither 00FF00 nor data:image — the promise made by that sentence on screen is kept

#### Scenario: AL-034 imported elements that were not touched stay exactly as they were
- **WHEN** a rect with `stroke-dasharray="4 2"` is imported and exported again without any change
- **THEN** that rect in the exported string still carries `stroke-dasharray="4 2"`, and its attributes were not rewritten into a generic shape

#### Scenario: AL-050 PNG export goes through the system save dialog and writes bitmap bytes
- **WHEN** the canvas holds one rectangle, 「导出 PNG」 is used and a .png path is picked in the dialog
- **THEN** the file that gets written holds PNG bytes and the toast reads 「PNG 已导出」
- **AND** the width and height handed to rasterization are the canvas's 960 × 640, and the string contains that rect

#### Scenario: AL-051 a text layer without a chosen font blocks the PNG export as well
- **WHEN** the canvas has a text shape with fontFamily unspecified and 「导出 PNG」 is used
- **THEN** no .png is written and the toast reads 「文字层「{名字}」还没有选择字体，导出前请先指定」

### Requirement: import only takes vectors, and flattened gradients are announced
Basis: only what can be edited is an asset; bitmaps are the underlay's business.

#### Scenario: AL-035 importing two shapes takes over the file dimensions
- **WHEN** an empty canvas imports a 500×300 SVG containing a rect and a path
- **THEN** the toast reads 「已导入 2 个图形」 and the canvas size marker reads 「500 × 300」
- **AND** the two new shapes in the layer list read 「文件名 1」 and 「文件名 2」

#### Scenario: AL-036 a file with nothing importable leaves the canvas alone
- **WHEN** an SVG containing only `<g>` elements and comments is imported
- **THEN** the toast reads 「SVG 中没有可导入的图形」 and the shape count is unchanged

#### Scenario: AL-037 flattening a gradient appends one more sentence
- **WHEN** a shape filled with a linearGradient is imported
- **THEN** the toast ends with 「 · 渐变已简化为纯色」

#### Scenario: AL-038 an unparseable string has a sentence of its own
- **WHEN** invalid XML is imported
- **THEN** the toast reads 「SVG 文件无法解析」 and the canvas is unchanged

### Requirement: the underlay is borrowed for tracing, it does not travel with the work
Basis: it is a reference, not content; the "rather large" gate measures dataURL characters (3,199,000 / 3,200,000).

#### Scenario: AL-039 importing an underlay enters adjust mode immediately
- **WHEN** an 80×60 image is imported onto the canvas
- **THEN** an image element appears in the underlay layer and the toast reads 「桌布已导入 · 拖动调整位置」
- **AND** the panel's meta row reads 「80 × 60 px」

#### Scenario: AL-040 a large image can still be traced but is not autosaved, and the warning comes once
- **WHEN** an image whose dataURL exceeds 3,199,000 characters is imported
- **THEN** the toast reads 「桌布图片较大，无法自动保存；本次会话内仍可正常描图」
- **AND** the panel's meta row switches to 「未自动保存 · 仅本次会话」

#### Scenario: AL-041 with the underlay hidden the adjust button does nothing
- **WHEN** 「可见」 is clicked to hide the underlay
- **THEN** the toast reads 「桌布已隐藏」, the image disappears from the canvas, and 「调整位置」 is disabled

#### Scenario: AL-042 the underlay is not in the document data
- **WHEN** an underlay is imported and autosave runs to the end
- **THEN** the persisted document data contains no data:image; the underlay only stores its own record

### Requirement: the wording on screen follows the language profile, and default names are translated along
Basis: a default name burns in the language of the moment it was written; on a switch the bilingual candidates
are recognised and rewritten, while a user-chosen name stays untouched.

#### Scenario: AL-043 switching to English changes every sentence on screen
- **WHEN** the language goes from 简体中文 to English
- **THEN** the primary button in the top bar reads 「Export SVG」, and the empty inspector no longer reads 「没有选中对象」

#### Scenario: AL-044 default names get translated, custom names do not
- **WHEN** there are two rectangles, 「矩形 1」 and one renamed to 「招牌底稿」, and the language switches to English
- **THEN** the first becomes 「Rect 1」 and the second stays as it was

#### Scenario: AL-045 the language choice itself is autosaved
- **WHEN** 「简体中文」 is chosen explicitly
- **THEN** the stored setting is zh, and switching back to 「自动」 deletes that entry

### Requirement: the canvas size only crops, it never shrinks the shapes
Basis: the modal copy promises the user "existing shapes stay where they are"; each of the three validation
levels has its own sentence.
The floor dropped from 64 to 8 on 2026-11-26 — the canvas must be shrinkable to icon sizes (app source images
are recommended at 256 or less, so small images have to be drawable too); the ceiling stayed.

#### Scenario: AL-046 empty input and illegal values each have their own sentence
- **WHEN** the width field is cleared and 「应用尺寸」 is clicked, then 4 is typed and clicked again
- **THEN** the first makes the error bar read 「请输入画布的宽度和高度。」 and the second reads 「尺寸需在 8 – 10000 px 之间。」

#### Scenario: AL-047 applying a size only changes the canvas
- **WHEN** the current 960×640 is changed to 800×600 and applied
- **THEN** the canvas viewBox reads 「0 0 800 600」, the toast reads 「画布已调整为 800 × 600」, and not one rectangle coordinate moved

### Requirement: grid and snap are switches, not modes
Basis: the snap threshold is 6 screen pixels converted; grid lines keep their stroke width under zoom
(vector-effect) — what is observable is "is it there, is the switch pressed".

#### Scenario: AL-048 switching the grid on puts a grid on the canvas
- **WHEN** the 「网格」 switch is clicked
- **THEN** a pattern named gridPattern appears in the stage defs and the grid layer holds one pattern rect covering the whole surface
- **AND** clicking again makes both disappear

#### Scenario: AL-049 the state of the snap switch is readable
- **WHEN** the 「吸附」 switch is clicked off
- **THEN** its aria-pressed reads false and the button's pressed-state class is gone

### Requirement: fit to screen derives its factor from the visible area
Basis: at zoom 1 the artboard's width is clamped at 980, so in a wider window it does not fill the visible
area — "fit to screen" uses the same ruler as the layout, which is why it can hand out a factor above 100%;
when the visible area cannot be measured it falls back to 100% rather than computing Infinity.

#### Scenario: AL-052 clicking 「适应屏幕」 makes the label read the factor computed from the visible area
- **WHEN** the visible area is 1400 × 900 and the canvas is 960 × 640, and 「适应屏幕」 is clicked
- **THEN** the zoom label reads 「118%」
- **AND** that button's hover note reads 「适应屏幕（Ctrl + 1）」

### Requirement: settings live in an in-app view, and the shell stays fixed dark
Basis: the language choice and the version read-out belong to the app, not to the host chrome; there is
no theme control here — the dark shell is the decision. The view opens and closes in place.

#### Scenario: AL-061 the top bar 「设置」 opens a view holding the language choice
- **WHEN** 「设置」 is clicked in the top bar
- **THEN** the view reads 「语言」 beside a choice offering 「自动」 「简体中文」 「English」, and has a 「返回」 button
- **AND** choosing English in it rewords the view itself (「Settings」 / 「Language」 / 「Back」), and 「返回」 closes it
- **AND** on an English interface the same entry button reads 「Settings」

#### Scenario: AL-062 the version line reads the app's own package version
- **WHEN** the settings view is opened
- **THEN** on the Chinese side it reads 「版本 {version}」 and on the English side 「Version {version}」
- **AND** that number equals the version in this app's own package.json, on both sides
