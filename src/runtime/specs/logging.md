# logging

## Purpose
The line shape of the log, the file split, and the bottom line that "writing a
log must never take the app down with it".

### Requirement: One file per day, fixed line shape
#### Scenario: LG-001 Logs land in a per-day file
- **WHEN** a line is logged today
- **THEN** it lands in `~\.airship\logs\airship-YYYY-MM-DD.log` (year-month-day of the local date), the file name carrying that day's date
- **AND** the directory is created automatically when missing

#### Scenario: LG-002 A line has the shape "time level [source] message detail"
- **WHEN** one info with a detail is logged
- **THEN** the line starts with an ISO timestamp, immediately followed by `INFO` padded to five columns, then `[source]` and the message
- **AND** the detail sits at the end of the same line and can be parsed back into the original object's content

#### Scenario: LG-003 Newlines in the detail fold into a visible marker; long details are truncated at 4000 characters
- **WHEN** the detail is a long text containing newlines
- **THEN** the line on disk is still **one line**, each newline replaced by `⏎`, and anything past 4000 characters is dropped
- **AND** when the detail cannot be serialized at all, `[unserializable detail]` is written, with no throw

#### Scenario: LG-004 The level decides the console outlet
- **WHEN** info / warn / error are logged respectively
- **THEN** warn goes to console.warn, error to console.error, info to console.log, and all three leave traces on disk

### Requirement: A failed log write is not fatal
#### Scenario: LG-005 A log that cannot be written must not take the app down
- **WHEN** the log directory path is occupied by a same-named file and the write fails
- **THEN** the logging call returns normally — no throw, no interruption of the current operation
- **AND** whatever belongs on the console still reaches the console
