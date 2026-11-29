# tray

## Purpose
The system tray: there is exactly one icon globally while several apps may all want it, so "who holds it" is a user-visible rule.

### Requirement: One tray icon, one holder
#### Scenario: TR-001 Whoever sets it holds it
- **WHEN** an app sets a tray state carrying tooltip text
- **THEN** the runtime records that app as the holder, and the tooltip and icon follow what it gave

#### Scenario: TR-002 Only the holder can clear the tray
- **WHEN** another app (or the holder itself) calls clear
- **THEN** anyone else's call is a no-op — the icon stays, the holder is unchanged; only the holder's call actually removes the icon

#### Scenario: TR-003 On shutdown everything is cleared, owner or not
- **WHEN** the app is about to quit
- **THEN** the tray icon is destroyed and the holding relationship is cleared

### Requirement: Tooltip text and icon
#### Scenario: TR-004 Overlong tooltip text is truncated to 120 characters
- **WHEN** an app passes a very long tooltip
- **THEN** the tray shows the first 120 characters, not a whole paragraph poured into a system notification

#### Scenario: TR-005 The badged icon is drawn by the app and handed over; if it cannot, the runtime default is used
- **WHEN** the app gives a 16×16 PNG dataURL
- **THEN** the tray uses it; when none is given (or it is an empty image) the runtime's own default icon is used, and the tooltip still updates
- **AND** passing only badge text (e.g. `3/5`) does not error — the icon stays default; text on a bitmap must be drawn renderer-side

#### Scenario: TR-006 The context menu has two clickable items
- **WHEN** the tray context menu is opened
- **THEN** 「Open app」 and 「Quit」 are readable, and the first line is the holder's tooltip, unclickable (explanatory only)

### Requirement: Clicks travel only to the holding app
#### Scenario: TR-007 Clicking the tray → the event goes only to the holder's window
- **WHEN** the user clicks the tray icon
- **THEN** only the holding app's window receives `tray:click`; no other app receives a single copy

#### Scenario: TR-008 By default the holder's window is brought to front; an app can opt out
- **WHEN** the user clicks the tray
- **THEN** without `focusOnClick: false` the holder's own window is brought to front; with false it is left alone
- **AND** when the holder itself is gone (no tray was ever set), clicking does nothing at all
