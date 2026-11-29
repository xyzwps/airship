# storage

## Purpose
How settings and data land on disk: how files are split, what happens when one
is corrupted, whether writes are atomic.
The directory layout is in [architecture](../../../docs/architecture.md) §9.

### Requirement: One settings file per app; the runtime holds none of its own
#### Scenario: ST-001 Apps cannot see each other's settings
- **WHEN** airship-ffmpeg writes one of its own settings and airship-s3 reads the same key name
- **THEN** airship-s3 cannot read airship-ffmpeg's entry (it gets its own fallback value)
- **AND** on disk there are two files: `~\.airship\data\airship-ffmpeg\settings.json` and `~\.airship\data\airship-s3\settings.json`, and the `~\.airship` root holds no settings file of the runtime's own

#### Scenario: ST-002 Writing undefined deletes that key
- **WHEN** an app sets a key to `undefined`
- **THEN** the key no longer exists in the file on disk
- **AND** reading it again returns the fallback value the caller passed

### Requirement: Landing on disk is "temp file + rename"
#### Scenario: ST-003 No half-written file is ever left mid-way
- **WHEN** a setting is written once
- **THEN** the directory holds only the renamed final file; the `.tmp` step leaves nothing behind
- **AND** the file content is complete parseable JSON, indented two spaces

### Requirement: A corrupt file is not fatal
#### Scenario: ST-004 A parse failure renames it as evidence, logs, and starts from empty
- **WHEN** an app's file content is broken JSON and someone then reads its settings
- **THEN** that read returns the fallback value instead of throwing
- **AND** the corrupt file is renamed to `<original-name>.bad` and left in place for inspection, and the log gains one line 「settings file failed to parse, reset to empty」

#### Scenario: ST-005 A top-level array or other shape likewise starts from empty
- **WHEN** the settings file contains a JSON array
- **THEN** reading yields an empty table plus fallback values; that shape is never used as settings

### Requirement: Consecutive operations must not overwrite each other
#### Scenario: ST-006 Two writes in a row: the final file contains both
- **WHEN** one app sets two different keys back to back
- **THEN** re-reading the file on disk shows both keys (the later write does not swallow the earlier one)

#### Scenario: ST-007 A full dump returns a copy; mutating it does not affect the main-process state
- **WHEN** an app dumps its settings and then mutates the returned object
- **THEN** reading a key again still returns the value the main process recorded

#### Scenario: ST-008 The first read/write after registration lands in its own directory, regardless of launch time
- **WHEN** the runtime is already up, a second instance forwards a new package in, and that app reads/writes its data for the first time
- **THEN** the path read lands under `~\.airship\data\<id>`; a missing directory is created on the spot, and the settings file is writable too
- **AND** no failure of the `Cannot read properties of undefined (reading 'data')` kind — the "directory table has no entry for it" class — ever appears
