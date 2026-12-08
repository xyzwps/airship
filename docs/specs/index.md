# Spec book index

The spec books are **the single list of airship's user-visible contracts**. Written for humans to read and review; the executable tests are their shadow, not the other way around.
This place holds only "what is observable" — not why, not how: for architecture and rationale see [../architecture.md](../architecture.md).

## Books and cases live next to the code they govern

```
src/runtime/specs/*.md        the runtime's books (windows & direct run, theme, contract bridge, storage, bundled backend, tray, logging)
src/runtime/tests/*.test.*    the runtime's cases; helpers/ holds the package tooling and real-manifest loading
src/apps/specs/*.md           app registration, manifests and the rules of the airship package
src/apps/<id>/specs/*.md      one book (or several) per app
src/apps/<id>/tests/*.test.*  each app's cases
src/sdk/tests/*.test.*        the SDK host's cases (SH-011 / SH-012 / SH-013 / SH-019 / SH-036 / SH-037 pin what the runtime provides;
                              the implementation lives in the SDK and the cases follow the implementation; ids unchanged)
src/sdk/specs/*.md            the SDK's own book (LA: the shared bilingual machinery)
src/shared/<pkg>/specs/*.md   one book per shared package; its cases go in tests/
docs/specs/index.md           this index — the only cross-area file, sitting at the same level as the architecture doc
src/<area>/<name>/tests/fixtures/   real samples travel with the cases that use them (wslc's real output is in src/apps/airship-wsld/tests/fixtures/)
```

`just casecov` recursively finds every `specs/*.md` and the cases under `tests/**`, so adding a new area requires no change to the checker.
The only exception is `templates/app/`: it is the sample for external authors to copy, its books and cases are not yet attached to any real app,
so it is excluded from the diff by directory name (`just test` does not run it either); only after copying into `src/apps/<id>/` do they fall under these rules.

## Structure (fixed four tiers)

```markdown
# bridge

## Purpose
One sentence: which slice of things this book governs.

### Requirement: the invariant this entry pins
Rationale: why it is set this way (one paragraph, pointing at a section of architecture.md).

#### Scenario: BR-003 calling under another app's identity is refused
- **WHEN** an airship-ffmpeg window calls an app API under airship-s3's identity
- **THEN** it is refused, and the reason is readable: "Identity mismatch: this window belongs to airship-ffmpeg, it cannot call as airship-s3"
- **AND** the call is written to the log (Identity mismatch: request rejected)
```

## Id rules

- Every `#### Scenario:` carries a stable ID shaped like `BR-001`, grouped by book prefix (see the index table below).
- **An ID is a stable handle, not reading order**: books are divided into sections by meaning, a new scenario first picks its section, then takes the next number under that prefix,
  so global IDs are not guaranteed to increase; what must hold is **ascending ID order within the same Requirement**.
- **Once committed, an ID is never reused or renumbered.** Deleting an entry is an explicit review action, and the reason the contract no longer holds must be stated. Three-digit range, capped at 999.
- **One Scenario ≤ 5 lines**: the test is "can this entry be read in one breath".

## Writing rules

1. **Write only observable results.** "Observable" falls into four kinds, each reachable by a test:
   - UI: visible text, button labels, disabled states, what changes after a click;
   - error text: the exact sentence thrown at the user;
   - things observable on the runtime side: files actually generated in the data directory, the shape of log lines, the command line and arguments handed to an external CLI;
   - geometry and memory: measured numbers (recorded in architecture.md §3.1; the book only carries the criterion).
   - ✗ `THEN the settings cache hits` (it stays green even with a wrong key) → ✓ `THEN after a restart you still read the same book id`
2. **Write no implementation**: no class names, method names, or widget names. When the implementation changes, the book should not.
   The only exception is **contracts at system boundaries**: the call contracts with `ffmpeg` / `wslc` (command lines, arguments, exit codes) and the
   cross-process calls into the runtime (exact error wording). They are the externally visible face and may appear — still without naming which class issues them.
3. **One Scenario pins one invariant.**
4. **A bug fix must add the Scenario first** (describing the symptom), then the executable case, then the code.
5. UI aesthetics (width, corner radius, alignment) never enter the books — that is the job of the `just shot` screenshot walkthrough, and its artifacts do not go into the codebase.
6. **An expectation you cannot turn into an executable criterion does not belong in a book.** Things only observable on a real machine (the single-instance lock, crash isolation, taskbar thumbnails)
   go in the matching section of [../architecture.md](../architecture.md); every entry in a book must have a case bound to its id.
7. When the "why it is set this way" of a contract is hard to state, give one pointer to architecture.md in the Requirement body — do not copy the rationale in as a long paragraph.

## Binding to tests

The executable side puts the id at the start of the case title:

```ts
it('BE-011 closing an app window also shuts down the backend under it', () => { … })
```

```bash
just casecov   # = vitest run spec-coverage, a two-way diff between book ids and case ids
```

An id in a book with no case bound = not implemented; a case carrying an id that no book has = private test (forbidden).
When one contract needs several cases, the id simply repeats; the diff only asks "is it there", not how many times.

## Book index

Verification tiers: **automated** = run by default under `just test`; **gated** = the case exists but is skipped by env var (needs a real environment); **shot** = `just shot`.

### runtime (`src/runtime/` + `src/shared/contract/`)

| prefix | covers | book | who touches it | verification |
|---|---|---|---|---|
| SH | windows & direct run (packages passed on the command line, one app one window, focus and forwarding decisions, window state, close-out) | `runtime.md` | anyone touching windows / direct run / taskbar | automated |
| TH | theme (three tiers, remembered per app, applied per window) | `theme.md` | anyone touching re-skinning | automated |
| BR | contract bridge (envelope unwrap, error wording, identity injection and impersonation refusal) | `bridge.md` | anyone adding methods or changing error wording | automated |
| ST | settings and data on disk (separate files, atomic writes, corrupt files become `.bad`) | `storage.md` | anyone changing data structures or persistence | automated |
| BE | an app's bundled backend (presence decided by package shape, request-reply, directory delivery, readiness handshake, exit and cleanup) | `backend.md` | anyone touching the backend channel and its lifecycle | automated |
| TR | tray (single occupant, clicks delivered only to the owning window, clean exit) | `tray.md` | anyone touching the tray | automated (gated: icons need a real machine) |
| LG | logging (daily files, line shape, write failure is not fatal) | `logging.md` | anyone changing the log format | automated |
| AP | app model and discovery (the manifest is a file convention, missing pieces explode at pack time, apps and the SDK do not import runtime) | `app-model.md` | anyone adding apps or changing manifest fields | automated |
| PK | disk shape of airship packages and direct-run registration (archive name `<id>.airship`, package manifest, reference boundary, app installers) | `package.md` | anyone changing the package format, the packer or registration checks | automated |

### shared packages (`src/shared/<pkg>/`)

| prefix | covers | book | who touches it | verification |
|---|---|---|---|---|
| TD | Chinese text decoding (BOM → strict UTF-8 → GBK) | `textdecode.md` | Reader body text and FFmpeg subtitle decoding | automated |
| CM | the shared base UI parts (picker, modal and settings-row behaviour; the library owns no wording) | `components.md` | any app replacing a hand-drawn control | automated |

### SDK (`src/sdk/`)

| prefix | covers | book | who touches it | verification |
|---|---|---|---|---|
| LA | the shared bilingual machinery (system detection, in-app switcher, per-app persistence, fallback wording, the shared language and theme vocabularies) | `lang.md` | anyone touching the language mechanism | automated |

### apps (`src/apps/<id>/`)

| prefix | covers | book | verification |
|---|---|---|---|
| VC | airship-ffmpeg (FFmpeg): stream selection, processing chain, command, queue | `airship-ffmpeg.md` | automated + gated (`VCP_E2E=1` real encoding) |
| BK | airship-reader (Reader): bookshelf and reader | `airship-reader.md` | automated + gated (real books) |
| LB | airship-reader's own library (index version, import dedup, covers, progress; the book lives inside the package with the library) | `library.md` | automated |
| DG | airship-dago (Dago): daily checklist, tray badge and its own title bar (the SH-037 example) | `airship-dago.md` | automated |
| LF | airship-life-game (Life Game): the 100 / 200 / 300 grid tiers and zoom, generation stepping, classic patterns and hand-drawn ones | `airship-life-game.md` | automated |
| AL | airship-svg-editor (SVG Editor, Albedo): the SVG workbench (shapes and path command stack, booleans, snap alignment, canvas cloth, bilingual, import/export) | `airship-svg-editor.md` | automated + screenshot walkthrough |
| OS | airship-s3 (S3): several sources and their memory, buckets and one-level objects with paging (a fixed page of 500 keys, draw whatever rows the endpoint returns), upload and download (including drop-and-release), preview, delete, object rename, bucket creation and temp links | `airship-s3.md` | automated + screenshot walkthrough (real endpoint) |
| CL | airship-wsld (WSLD): container list and detail | `airship-wsld-containers.md` | automated (test double) + gated (`AIRSHIP_WSLD_INTEGRATION=1`) |
| CA | airship-wsld: container lifecycle actions | `airship-wsld-container-actions.md` | same as above |
| WL | airship-wsld: container logs (tail line count, timestamps, live) | `airship-wsld-logs.md` | same as above |
| IM | airship-wsld: image list, pull (including the pull dialog: command, elapsed wait, raw output), delete and force delete | `airship-wsld-images.md` | same as above |
| RB | airship-wsld: run-command orchestration (assembly, validation, read-back, in-place execution and history) | `airship-wsld-run.md` | same as above |
| IC | Icon Helper: SVG in, `icon.png` and a 7-frame `icon.ico` out (framing, directory fields, wording for what cannot be drawn) | `airship-icon.md` | automated + screenshot walkthrough (actually painted pixels) |

Books deliberately **not opened** during the port (the original had them, this round does not): `registry-mirror`, `pull-progress`,
`settings` (airship-wsld's own settings page). Why they are still unopened and which layer each would touch is
recorded uniformly as TD-008 to TD-010 in [../todo.md](../todo.md); this index no longer copies the reasons.
`run-builder` was opened on 2026-11-20 as the RB book above: ids follow the original (RB-001~053),
the original RB-026 and RB-053 were explicitly deleted, with the reasons in the notes at the end of the book.
The PD book (PDF: shelf and reading) retired in full along with the PDF app on 2026-11-26, and the library's `pdf` format slot was deleted with it
(the reasons for the explicit BK-003 and LB-013 deletions are in the notes at the end of those two books); neither the PD prefix nor its ids will be reused.

`runtime.md` and `theme.md` are not ported either: windows, direct run and re-skinning belong to the airship runtime itself (SH / TH in this index).

## Opening a new book

Add a row to the index table, take an unused two-letter prefix, open a new book.
After the book is written, run `just casecov`: any unbound id is listed one by one.
