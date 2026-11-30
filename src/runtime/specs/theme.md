# theme

## Purpose
Choosing and landing the three theme modes: each app minds its own theme, each window applies the theme to its own document, and who computes "follow the system".
The remaining window and direct-run rules live in `runtime.md`.

### Requirement: Each app changes only its own theme mode
The theme belongs to window look-and-feel (same family as minimize/close), not to the settings surface; it lands in that app's own settings file. The runtime holds no global theme and broadcasts nothing — one app changing its mode does not move the others.

#### Scenario: TH-002 An app can change its own theme without touching the settings surface
- **WHEN** an app that never writes a single setting (life-game is one) changes its own theme mode
- **THEN** the change succeeds, and its own settings file records the new mode
- **AND** every app window gets a setter; a "read-only" answer does not exist

#### Scenario: TH-004 Light and dark land as directly resolved results
- **WHEN** the key is clicked to switch to 「Light」
- **THEN** the request sent to the runtime carries mode `light` and resolved `light`

#### Scenario: TH-012 The theme key on the title bar is an icon cycling three modes
- **WHEN** the theme key on an app window's title bar is clicked four times starting from 「Follow system」
- **THEN** it is an icon key drawing the current mode: 「Follow system」 is a half-lit circle, 「Dark」 a crescent, 「Light」 a sun
- **AND** it passes through 「Dark」, 「Light」, back to 「Follow system」, then 「Dark」 again — the cycle never reverses or skips, and there is no theme dropdown in the UI

#### Scenario: TH-013 The pure-icon key states "which mode now, which mode a click moves to"
- **WHEN** the mouse hovers over the key, or a screen reader reads its accessible name
- **THEN** the hover text reads 「Theme: Dark (click to switch to Light)」 and the accessible name reads 「Theme: Dark, click to switch to Light」
- **AND** the mode names match the actual cycle; no icon-only key with an empty hover text exists

#### Scenario: TH-014 Changing the mode touches only this app; other apps do not follow
- **WHEN** two apps each have their own window and one switches its theme from dark to light
- **THEN** the other's theme snapshot reads back unchanged, and its settings file has not changed by a single byte
- **AND** no theme-broadcast channel exists; a mode-change request writes only its own settings

#### Scenario: TH-015 For 「Follow system」 the actual light/dark is computed by this window and handed to the runtime
- **WHEN** the system preference is dark and the key is clicked to switch to 「Follow system」
- **THEN** the request sent to the runtime carries `system` together with the actually computed `dark`
- **AND** the main process never guesses the system preference (it has no matchMedia)

### Requirement: Every window must apply the theme to its own document
After windowing, each window is a separate document: if nobody applies it, the window's CSS variables stay empty.

#### Scenario: TH-005 After mount the document carries the actually effective light/dark
- **WHEN** the runtime says dark is in effect and an app window mounts
- **THEN** on this window's `<html>`, `data-theme` is `dark` and `color-scheme` is also `dark`
- **AND** once the effective value switches to light, the same document follows to `light`

#### Scenario: TH-006 While the bridge has not answered yet, paint by the system preference to avoid a white flash
- **WHEN** the theme query has not returned yet
- **THEN** the first frame's light/dark comes from the system's `prefers-color-scheme`, not from blank or default light

### Requirement: The main process does not invent an actual value when reading the theme
`system` is only computed accurately on the renderer side; the main process just falls back.

#### Scenario: TH-008 With no theme ever recorded, reading gives follow-the-system
- **WHEN** an app's settings have never written a theme
- **THEN** the mode read back is `system`
- **AND** resolved falls back to "the mode that actually took effect last time", defaulting to `light`

#### Scenario: TH-009 A recorded mode reads back verbatim
- **WHEN** an app's settings hold `{ mode: 'dark' }`
- **THEN** the mode read back is `dark`, and resolved is also `dark`

<!--
  TH-001, TH-003, TH-007, TH-010, TH-011 deleted on 2026-11-19: the launcher's key and the global broadcast retired.
  The key's icon shapes, cycle order and wording moved into the SDK title bar, pinned onward by TH-012/TH-013;
  "follow-the-system is computed renderer-side" is pinned onward by TH-015; the broadcast is gone, and same-document
  sync falls under TH-005's landing criteria. TH-002 was inverted to "an app can change its own theme".
  Numbers are never reused and never reordered.
-->
