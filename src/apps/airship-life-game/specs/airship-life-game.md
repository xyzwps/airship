# airship-life-game

## Purpose

Game of Life: an n×n grid evolves generation by generation under B3/S23; the UI offers classic
patterns and lets players paint their own starting pattern. This booklet pins size semantics,
simulation outcomes, and "what a click turns into"; whether the grid extent is actually visible
belongs to `just shot`.

### Requirement: The world is only the grid; cell size is computed from the viewport

Basis: there is no "canvas" layer here and no "zoom stop" family of keys — only two things:
cell count (the player picks) and pixels per cell (computed from the viewport).

#### Scenario: LF-001 The stat line names the current grid and how big a cell is
- **WHEN** Life Game is opened
- **THEN** the stat line reads "Grid 100×100" and also the "N px/cell" section
- **AND** retired wording like "画布 1000×1000" never appears again

#### Scenario: LF-026 The whole grid fills the viewport's short side; the long-axis slack splits to both sides
- **WHEN** looking at the grid area and the stop keys on the UI
- **THEN** the canvas side length equals "cell count × the px/cell the stat line names", same number for width and height
- **AND** it sits dead center in the grid area — slack doesn't pile in the bottom-right
- **AND** there is no row of "pixel stop" keys and no 「适应」 button (the whole zoom family was deleted)

### Requirement: Grid size has three stops; switching restarts the grid

#### Scenario: LF-005 Changing grid size is a restart: new cell count, generation 0, a running sim stops
- **WHEN** "200×200" is clicked first
- **THEN** the stat line simultaneously reads "Grid 200×200" and "Gen 0 · Alive 5", and play is no longer in the selected state
- **AND** the UI reads "Switched to a 200×200 grid — starting over at generation 0"
- **AND** among the three stops (100 / 200 / 300) the lit one is always the current one

#### Scenario: LF-006 Every entry of the pattern library also fits on the smallest grid stop
- **WHEN** checking the bounding box of each library entry one by one
- **THEN** none exceeds 100×100 cells, and none is an empty shape
- **AND** no group among the five is empty

### Requirement: The rule is B3/S23; the edge stop decides how out-of-bounds neighbors count

Basis: a cell on the edge can't count what lies outside — that's "wall"; continuing from the
opposite edge is "wrap". Both stops are needed — wrap lets spaceships travel forever, wall makes
"shattering against the edge" a visible lesson. Wrap is the default.

#### Scenario: LF-007 On the wall stop, the corner trio counts only neighbors inside the grid
- **WHEN** the edge is "Wall" and live cells sit at (0,0), (1,0), (0,1), then one generation runs
- **THEN** (0,0) counts 2 neighbors and stays, per "2 or 3 keeps it alive"
- **AND** outside the grid nothing counts as a cell, and no neighbor wraps back from the bottom-right corner

#### Scenario: LF-008 Three in a row flips sideways and upright, returning within 2 generations
- **WHEN** one horizontal row of three is placed and two generations run
- **THEN** generation 1 is a vertical column of three, generation 2 is back to the row

#### Scenario: LF-009 Two adjacent cells die out; a 2×2 block never moves
- **WHEN** only two adjacent live cells run one generation; then a 2×2 block runs ten
- **THEN** both cells die (each has only one neighbor), and the block hasn't moved a single cell

#### Scenario: LF-028 On the wrap stop, an edge cell connects from the opposite side
- **WHEN** the edge is "Wrap" and one live cell sits only at the bottom-right (99,99)
- **THEN** the top-left (0,0) counts 1 neighbor — that's (99,99) wrapped around
- **AND** switching to "Wall", the same position counts 0

#### Scenario: LF-029 The edge has two keys, wrap lit by default, and switching clears neither the grid nor the generation
- **WHEN** a few cells are placed, two single steps run, then "Wall" is clicked
- **THEN** "Wall" is in the selected state and "Wrap" isn't, while the stat line still shows that same generation and live count
- **AND** when the UI opens, the lit one is "Wrap"

#### Scenario: LF-030 The same glider: 200 generations on wrap still 5 cells, on wall it smashes at the edge
- **WHEN** a glider is centered and each stop runs two hundred generations
- **THEN** the wrap board still counts 5 cells (it wraps around and travels forever)
- **AND** the wall board counts something other than 5 — it broke apart on the bottom-right edge

### Requirement: How generations advance is visible on the UI

#### Scenario: LF-010 One step adds one generation and the picture really advances one generation
- **WHEN** a row of three is placed and "Step one generation" is clicked
- **THEN** the stat line reads "Gen 1 · Alive 3", and one more click shows "Gen 2"

#### Scenario: LF-011 Play runs on its own at the stop's pace; pause freezes on the current generation
- **WHEN** play is clicked and half a second passes; then it's clicked again
- **THEN** the generation has advanced by more than one
- **AND** after another half second, the generation stays at the number read at the moment of pressing

#### Scenario: LF-012 When everything dies no one has to watch: it stops itself and says a line
- **WHEN** the grid is cleared, a single live cell is painted, play is clicked, and it waits to die out
- **THEN** the stat line reads "Alive 0" and the play key is no longer in the selected state
- **AND** the UI reads "All cells died — stopping."

### Requirement: The starting pattern is painted entirely by the player

#### Scenario: LF-013 Pressing on a dead cell makes the whole stroke paint live
- **WHEN** "Clear grid" is clicked, then the mouse is held from (1,1) and dragged to (3,1)
- **THEN** the stat line reads "Alive 3" and the generation is still 0
- **AND** the middle cell (2,1) is included too — a fast drag reports only the two endpoints, so the line must not break

#### Scenario: LF-014 Pressing on a live cell makes the whole stroke erase
- **WHEN** after clearing, cells (1,1) to (3,1) are painted, then the mouse is held from (2,1) and dragged to (3,1)
- **THEN** the stat line reads "Alive 1" — the stroke erased exactly the pressed cell plus the cells it passed over

#### Scenario: LF-015 Clearing the grid resets the generation and the running key together
- **WHEN** a few cells are placed and play is on, then "Clear grid" is clicked
- **THEN** the stat line reads "Gen 0 · Alive 0" and play is no longer in the selected state
- **AND** the UI reads "Grid cleared."

#### Scenario: LF-016 The random click restarts at generation 0, and the same seed gives the same picture
- **WHEN** the random key is clicked
- **THEN** the stat line reads "Gen 0" with a live count above 0, and a running key stops
- **AND** filling twice with the same seed and the same density gives cell-for-cell identical boards

### Requirement: Classic patterns place and speak; no note is written from memory

Basis: every shape has a source (coordinates from published tutorials, or exhaustively measured
fixed-point placements of two blocks in a small window), and every number was measured on this
grid. Get a number wrong and the case goes red.

#### Scenario: LF-017 The library is an accordion: the five group headers appear in order, one group open at a time
- **WHEN** Life Game is opened
- **THEN** the headers "Still lifes", "Oscillators", "Spaceships", "Methusalehs", "Guns" read out in order, each carrying its own count
- **AND** only the "Still lifes" group is expanded; the patterns of the other four groups can't be read on the UI

#### Scenario: LF-018 The periods the notes state really hold in the simulation
- **WHEN** each still life and oscillator is placed on the grid and its period measured
- **THEN** Block, Boat, Beehive, Loaf all have period 1; Blinker, Toad, Beacon 2; Pulsar 3; Pentadecathlon 15

#### Scenario: LF-019 The drift the spaceship notes state is real
- **WHEN** the per-period drift of the glider and the lightweight spaceship is measured
- **THEN** the glider moves 1 cell down-right in 4 generations; the lightweight spaceship moves 2 cells right in 4

#### Scenario: LF-020 Diehard dies out clean; the two seeds are still changing long after
- **WHEN** Diehard, Acorn, and the R-pentomino are each measured
- **THEN** Diehard has nothing left by generation 130
- **AND** Acorn and the R-pentomino are still alive at generation 300 and never repeated themselves within 200 generations

#### Scenario: LF-021 The pulsar's live counts cycle 48 → 56 → 72
- **WHEN** the live counts of the pulsar's first four generations are read
- **THEN** they read 48, 56, 72, 48

#### Scenario: LF-022 The gun adds one glider every 30 generations, and lands top-left where it can travel
- **WHEN** the gun is placed on a 100×100 grid at the library's anchor and generations 30, 60, 90 are counted
- **THEN** the live counts read 41, 46, 51 in order — exactly +5 cells (one glider) every 30 generations
- **AND** its anchor hugs the top-left corner, not the center of the grid

#### Scenario: LF-023 Clicking a pattern swaps in a fresh starting point: only it remains, generation resets, a running sim stops
- **WHEN** "Block" is clicked first and run a few generations, then "Glider" is clicked
- **THEN** the stat line reads "Gen 0 · Alive 5" — block's four cells are gone, only the glider is on the grid
- **AND** play is no longer in the selected state, and the UI reads `Swapped in "Glider" — starting over at generation 0`

#### Scenario: LF-027 Clicking a group header switches which group is open; clicking again collapses it
- **WHEN** the "Spaceships" row's group header is clicked
- **THEN** "Glider" and "Lightweight spaceship" can be read, while "Block" and "Blinker" no longer appear
- **AND** clicking the "Spaceships" header once more collapses all five groups; not a single pattern item is readable on the UI

### Requirement: The first open already shows something

Basis: an empty grid plus a row of controls looks like a to-do list, not a learning tool; give a
parked glider first — press play and it goes.

#### Scenario: LF-024 On open a glider sits at generation 0, not running on its own
- **WHEN** Life Game is opened
- **THEN** the stat line reads "Gen 0 · Alive 5" and the play key is not in the selected state
- **AND** pressing play and running a few generations, the live count stays 5 (it travels, it doesn't shatter)

### Requirement: The interface speaks Simplified Chinese when asked

Basis: the language machinery is the SDK's (book `lang.md`, LA); this book pins its own Chinese wording.
The English sentences above stay what the interface speaks while the language is English.

#### Scenario: LF-031 Switching to 简体中文 turns the bar and the library Chinese
- **WHEN** the language switcher, which sits in the settings view, is set to 「简体中文」
- **THEN** the lit edge key reads 「环绕」, the library header reads 「经典图案」 and the stat line names 「网格 100×100」
- **AND** the clear key's tip reads 「清空网格」, and no English header ("Classic patterns") is left on screen

#### Scenario: LF-032 A notice already on screen re-paints in Chinese after the switch
- **WHEN** "Block" was clicked and the notice reads `Swapped in "Block" — starting over at generation 0`, then the language switches to Chinese
- **THEN** the notice reads 「已换成「方块」——从第 0 代重新开始」 without another click
- **AND** a standing "Grid cleared." reads 「网格已清空。」 the same way

#### Scenario: LF-033 The language choice is remembered by this app alone
- **WHEN** 「简体中文」 is chosen, then a fresh launch reads the same settings back
- **THEN** this app's settings entry `lang` reads `zh`, and the first painted library header is 「经典图案」

### Requirement: Settings live on a view inside this window, opened from the bar

Basis: one entry key on the bar; the view floats over the board — this app opens no second window and
has no routes. The language switcher, the theme stop list, and the app's own version read there.

#### Scenario: LF-034 The settings key opens the view; its lines read in both languages, and Back closes it
- **WHEN** the 「Settings」 key is pressed, then 「简体中文」 is chosen on the language line, then Back
- **THEN** while open the lines 「Language」「Theme」 are readable with the version under them, and in Chinese 「语言」「主题」「版本」
- **AND** the language switcher is no longer on the bar before the view opens
- **AND** after Back none of those lines is readable on screen

#### Scenario: LF-035 The version line reads this app's own package version
- **WHEN** the settings view is open in English
- **THEN** the version line reads "Version x.y.z" with exactly the version this app's package.json carries,
  and in Chinese the same number under 「版本」

#### Scenario: LF-036 Choosing Dark goes dark at once and survives relaunch
- **WHEN** the theme line is set to "Dark"
- **THEN** the window turns dark at once, and a fresh launch reading the same settings back opens dark
- **AND** the three choices it lists read "Follow system", "Dark", "Light" — the English tier of the SDK's
  shared theme vocabulary, whose Chinese tier is pinned in LA-009

