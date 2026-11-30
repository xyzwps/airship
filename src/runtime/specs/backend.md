# backend

## Purpose
The backend program an app ships with: how the frontend calls it, which
directories it receives, what happens when it exits, when it gets reaped.
The backend **is not in the manifest**: its presence is by convention — one
`backend.ts` or `backend.js` in the app directory of the source project,
compiled by the packing pipeline into the archive-root `backend.js`
(`package.md` PK-040 / PK-041); the runtime starts a process only when it sees
that entry. The conversation reuses the bridge's envelope and single event
channel (`bridge.md`); this book pins **the sentences the app can read when it
calls, and what the runtime side can observe**. Crash isolation and the process
shape on real machines (a standalone Node process, the parent/child message
channel asymmetry, the ready handshake) are recorded from measurement in
[architecture](../../../docs/architecture.md).

### Requirement: Whether a backend exists is judged by package shape; identity and origin still pass the same gate
#### Scenario: BE-001 No backend.js at the archive root: the call is refused and the convention is spoken
- **WHEN** an app whose archive root has no `backend.js` entry calls `api.backend.invoke`
- **THEN** refused, with the reason verbatim 「<id> ships no backend program: the package root needs backend.js — put a src/backend.ts or src/backend.js in the source project and packing will include it」

#### Scenario: BE-002 Calling under another app's name is refused
- **WHEN** the airship-ffmpeg window starts a backend call as `airship-s3`
- **THEN** refused, with the reason readable as 「Identity mismatch: this window belongs to airship-ffmpeg, it cannot call as airship-s3」

#### Scenario: BE-003 An illegal method is read back verbatim
- **WHEN** the call passes method as an empty string or a number
- **THEN** refused, with the reason readable as 「method must be a non-empty string, got <verbatim value>」

### Requirement: One call is one request-answer round; only the result comes back
#### Scenario: BE-004 On success the app receives only the value
- **WHEN** the backend answers `add` with success and a value
- **THEN** what the app awaits is that value itself; the method and payload the backend received match what the frontend sent, verbatim

#### Scenario: BE-005 A failure from the backend reads through verbatim, wrapped in no second layer of wording
- **WHEN** the backend answers a call with failure, the reason written 「No such todo」
- **THEN** what the app catches is exactly 「No such todo」 — no internal wording such as "Error invoking remote method"

### Requirement: The backend is its own process; the directories it gets are only its app's family
#### Scenario: BE-007 Starting the backend hands it the three locations verbatim
- **WHEN** the runtime starts a backend program for an app
- **THEN** its launch environment reads `AIRSHIP_APP_ID` (this app's id), `AIRSHIP_DATA_DIR` and `AIRSHIP_CACHE_DIR` (absolute paths of its own data and cache directories)
- **AND** what gets started is the flattened shadow properly landed on disk, its file name ending in `.cjs` — the extension carries the CommonJS declaration, so even if the landing spot sits inside the directory tree of a package.json declaring `"type": "module"` (an external author's dev-mode landing spot is inside the project), it still starts

#### Scenario: BE-008 Never reporting ready voids the start and leaves no process
- **WHEN** the backend entry starts but never sends the first ready handshake
- **THEN** the call is refused, with the reason readable as 「<id>'s backend never reported ready within 10s: the backend entry must first send the runtime { ready: true }」
- **AND** that process is reaped — no "half-started" mess is left behind

### Requirement: The lifecycle follows the window
#### Scenario: BE-009 The backend exits mid-flight; in-flight calls are refused with the method named
- **WHEN** a call is still awaiting its answer when the backend process exits
- **THEN** that call is refused, with the reason readable as 「The backend exited mid-flight; <method> never got an answer (the next call starts a fresh one)」

#### Scenario: BE-010 Calling again after an exit starts a fresh process and succeeds
- **WHEN** the backend has exited and the frontend makes another call
- **THEN** the call succeeds and the value comes back normally; it runs in a newly started process, not the dead one

#### Scenario: BE-011 Closing the app window reaps the backend under it
- **WHEN** an app's backend is still running and its window is closed
- **THEN** its backend process is reaped, and in-flight calls hear the BE-009 sentence
- **AND** no other app's backend is touched

#### Scenario: BE-012 A call that times out is refused alone, not the rest
- **WHEN** the backend is slow to answer a particular call (past 30 seconds)
- **THEN** that call is refused, with the reason readable as 「The backend never answered within 30s: <method> (the call was cancelled; the backend process stays up — a late answer is dropped)」
- **AND** the backend process is not reaped, and later calls still go through as usual

### Requirement: What the backend pushes goes only back to its own window
#### Scenario: BE-013 A backend push reaches only the owning window
- **WHEN** airship-ffmpeg's backend pushes an event
- **THEN** the airship-ffmpeg window receives one `backend:event` with method and payload verbatim; windows of other apps receive none

#### Scenario: BE-014 The backend process exiting makes the owning window receive backend:exited
- **WHEN** the backend process exits while event tasks are still in flight (crash or reap, both count)
- **THEN** the owning window receives one `backend:exited`
- **AND** in-flight answer-style calls each still hear the BE-009 sentence; the two routes never substitute for each other

<!--
  BE-006 deleted 2026-11-23: the backend exit capability bit and manifest field gave way to the
  src/backend.ts|js → archive-root backend.js convention (package.md PK-040 / PK-041); the pairing contract
  "declared authorization but no entry written" lost its subject;
  BE-001 was rewritten accordingly to "no backend.js at the archive root, speak the convention". Numbers are never reused or renumbered.
-->
