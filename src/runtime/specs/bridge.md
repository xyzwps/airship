# bridge

## Purpose
The call layer between an app and the runtime: how return values are unwrapped,
how failures are spoken, where identity comes from.
The inventory of contract methods lives in [architecture](../../../docs/architecture.md) §5;
this book covers only "results the user/developer can see".

### Requirement: Calls return only the envelope; a failure must be a readable sentence
The renderer side sees a plain `try/catch`, never Electron's internal wording.

#### Scenario: BR-001 A successful call hands the app only the value
- **WHEN** the app calls a contract method and the runtime carries it out
- **THEN** the app receives the value itself, with no `ok` / `value` envelope in sight

#### Scenario: BR-002 On failure the reason is spoken, not Electron's wording
- **WHEN** the same call is refused or mishandled by the runtime
- **THEN** the `Error.message` the app catches is the human-readable reason
- **AND** no internal wording such as `Error invoking remote method` appears in it

### Requirement: Identity is injected by the runtime; no impersonating another app
There is no "pass an id" action on the app side; the main process resolves ownership from the source window once more.

#### Scenario: BR-003 Calling under another app's name is refused
- **WHEN** the airship-ffmpeg window calls an app API as airship-s3
- **THEN** refused, with the reason readable as 「Identity mismatch: this window belongs to airship-ffmpeg, it cannot call as airship-s3」
- **AND** this call is logged as 「Identity mismatch: request rejected」

#### Scenario: BR-004 An unregistered source is always refused
- **WHEN** a window the runtime did not open (or one already destroyed) makes a call
- **THEN** refused, with the reason readable as 「Rejected: the caller is not a window registered by the runtime」

### Requirement: An illegal argument must be read back verbatim
Contract-method inputs are shape-checked first; when refused, the received value is read back as-is — nobody is left guessing at "undefined".

#### Scenario: BR-008 An illegal argument must be read back verbatim
- **WHEN** the app passes a key, method or such as an empty string or a non-string
- **THEN** the reason is readable in a shape like「key must be a non-empty string, got 0」, reading the received value back verbatim

### Requirement: Drag-and-drop files become local paths computed in place on the renderer side, not across the bridge
preload uses Electron's `webUtils.getPathForFile` on the object the browser already handed over; no new authorization surface is added.

#### Scenario: BR-012 A dropped file becomes a path on the renderer side in place, occupying no authorization surface
- **WHEN** the app window hands a file from a drag/selection event to `api.files.pathFor`
- **THEN** a file with a real body on disk gets its local absolute path; a JS-invented one (no corresponding file on disk) gets an empty string
- **AND** an app that never touches settings still gets the path — it merely reads the name off the object the browser already gave you; the bytes of that file are for the app's own packaged backend to read

### Requirement: Events reach only the window that should receive them
A single channel, delivered by ownership; one listener throwing does not affect the others.

#### Scenario: BR-009 The renderer side cannot obtain ipcRenderer
- **WHEN** looking at what the bridge exposes
- **THEN** there is only the wrapped `airship` object, no second runtime-side surface
- **AND** nowhere is `ipcRenderer` handed over whole

#### Scenario: BR-010 Other apps do not receive this app's events
- **WHEN** the backend under airship-ffmpeg pushes an event
- **THEN** only airship-ffmpeg's own window receives it; the airship-s3 window receives none
- **AND** when the airship-ffmpeg window is not open the event is dropped — no broadcast fallback

<!--
  BR-005 deleted 2026-11-19: the launcher retired; the bridge keeps only the app surface, so "two surfaces going their own ways" lost its subject.
  BR-011 deleted 2026-11-24: the `net` capability family retired (along with the CSP net variant and the window webSecurity exemption).
  The only remaining route to external services is the app's own packaged backend process (backend.md), which is not in the renderer-side authorization surface;
  previously only airship-s3 used this bit, and after the migration no app needs a same-origin-policy exemption. Numbers are never reused or renumbered.
  BR-006 deleted 2026-11-27: the capabilities family retired wholesale (invariant I-3 cancelled with it). The renderer process has no sandbox,
  these bits never stopped anyone determined to route around them, and settings / log / tray / notify are all basics every app wants —
  the rejection sentence "capability X not declared" disappeared with them, leaving only the identity gate, that name list, and grants.
  The entire proc-tools.md book (PT-001~PT-008, PT-010) was explicitly deleted 2026-11-27: external tools retired from the runtime wholesale.
  The gate was never as strong as its promise — the app's own packaged backend is an unrestricted Node process, so what it can run has no boundary there;
  putting another tool table on the runtime side only made honest authors write one extra declaration line; and discovery logic (where ffmpeg lands on a given machine)
  was always this machine's knowledge, not something a published contract should custody. External commands are now the app's own backend's job (backend.md).
  BR-007 explicitly deleted 2026-11-28: the shared-namespace family retired — Reader was the library's only consumer,
  "shared" long ago had no second subject; the data landing spot moved to Reader's own data directory (data/airship-reader/library/),
  and the runtime no longer custodies any shared area. Number not reused.
  The entire grants.md book (GR-001~GR-008) together with the contract's `fs` surface was explicitly deleted 2026-11-29, for two layers of reasons.
  First, that path table was a formality: it only governed calls crossing the bridge, while the app's own packaged backend is an unrestricted Node process
  with node:fs at hand — it could ignore every rule on the table without writing a line; and a willing circumventer could bypass it anyway (spawn a process, read the disk).
  Second, layering did not belong here: the renderer process only renders — reading a file's size, grabbing the head of a subtitle, copying into cache, cleaning temp files are none of them rendering concerns —
  they are the app's own business, with landing spots decided by `AIRSHIP_DATA_DIR` and the paths the dialog returns. So the whole fs surface — read / write / stat / list /
  copy / remove / ensureDir / resolveInData — vanished from the bridge, and the matching readDenied / writeDenied / pathEscape rejection
  sentences vanished with it; the only file-related thing left on the bridge is `files.pathFor` (it reads the object the browser already handed over, crosses no bridge, occupies no authorization surface).
  The disk-using apps reader / svg-editor / icon each gained a packaged backend; the rest already had one.
  The boundary collapsed to the identity gate plus the package-shape convention (a backend starts only if the package contains `backend.js`). Numbers are never reused.
-->
