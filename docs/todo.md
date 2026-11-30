# TODO (the only copy in this repo)

This file centrally records every "not done yet / can't be done / not this round" item in airship.
**No content is copied elsewhere**: the architecture doc, the release doc, and the spec index carry
only a status marker or a one-line pointer back here; details and rationale live in this book.

Three rules:

- The `TD-###` ids are stable handles: never reused, never renumbered; Scenario ids in the spec
  books (the SH-010 kind) are a separate system.
- When something is done, **delete the whole entry** — do not mark it "done". The history is
  carried by the commit message; state clearly which entry it closed.
- Each entry states exactly three things: what it is, why it is still hanging, and where touching
  it would reach.
- Until someone has made a decision, you must not record a todo on your own initiative!

---

## Project issues
- [ ] Check the grants residue

## Engineering issues
- [ ] I see a lot of stale material in comments, piling up more and more
- [ ] AI seems inclined to record history in every corner; I want a thing deleted cleanly, yet traces
      are left everywhere, polluting later context. E.g. I asked to delete capabilities, and traces
      like "capabilities removed at <date>" ended up scattered all over the place……


## Runtime & release

### TD-001 Shortcuts (`.lnk`) still have no per-app identity

The windows' taskbar identity is already split per app: `setAppDetails` gives each window
`dev.xyzwp.airship.<id>`, the icon comes from the `icon.ico` prepared inside the package, and the
relaunch command has the same shape as the shortcut (criteria SH-010 / SH-034 / SH-035; the
prepared copy is PK-036). Of the four places originally listed, the first three landed on
2026-11-19; **only the fourth remains**: the `.lnk` left by the app installer carries no
`System.AppUserModel.ID`.

Why it is still hanging: `code/make-app-installer.mjs` uses bare NSIS `CreateShortcut`, which
cannot write `.lnk` properties — that is `IPropertyStore`, needing a ShellLink-style plugin, and no
"without downloading an extra plugin" solution has been found yet. The symptom is also untested:
window identity is already split, but whether the two shortcuts on the Desktop / Start menu and a
taskbar pin still group under the runtime is only known by pinning once on a real machine.

Where touching it would reach: the two `CreateShortcut` calls (Desktop + Start menu) in
`installerScript` inside `code/make-app-installer.mjs` — either bring an NSIS plugin that can write
`.lnk` properties, or go the `IShellLink` COM route.

### TD-013 SDK standalone release and version negotiation

A package is built against some SDK version yet must run inside whichever runtime version is on the
user's machine — this edge is still aligned today by "same repo, same build". The "SDK standalone
release" half landed on 2026-11-23: `@airship/sdk` and `@airship/contract` point their `exports` at
their own `dist/`, `just build-libs` compiles them, `sdkVersion` is read from `src/sdk/package.json`,
and versions evolve independently. Three things are still missing: the runtime-side check of
`requiresRuntime` (currently recorded but not enforced), a readable reason shown before a direct run
when incompatible (instead of opening a white window), and the runtime-side API discipline of
add-only — no changing, no removing. Changing the SDK or contract-layer exports equals changing the
public surface.
Source: the third step fixed at the 2026-11-07 package split (tiers A/B/C/D have landed; this is
its follow-up).

### TD-014 Package provenance trust and updates

There is only one install path now: run the app's own per-user installer
(`code/make-app-installer.mjs`, PK-031~035) — find the runtime, the welcome page reads out the
install location (one more sentence when a backend is bundled), drop into
`~\.airship\apps\<id>\`, leave shortcuts. Uninstall deletes the install directory / shortcuts /
HKCU registry entries and leaves data alone (PK-034). The old "drag it into the launcher to
install" and "uninstall from the launcher's toolbar management key" family retired with the
launcher; "roll back to the factory version" does not exist either — the runtime installer is pure
runtime, there is no factory copy to roll back to. Two things are still missing, and both grow more
urgent once this entry point gets convenient:

1. **Provenance trust.** Today any archive with a well-formed shape installs; neither the runtime
   nor the installer knows who produced it. Signatures or checksums presuppose the certificate from
   TD-003. (The `.sha256` next to an installer only guards transit tampering; it proves nothing
   about origin.)
2. **Updates.** After installing 0.3.0 nobody tells you 0.4.0 exists; this and TD-004 (the runtime's
   own auto-update) are two halves of one chain. App versions evolve independently; updating an app
   = rerunning its installer to overwrite the archive — today entirely by hand.

Source: steps four and five of the 2026-11-07 packaging route; after the 2026-11-19 runtime
conversion, the install entry point became the app installer.

### TD-003 No code-signing certificate

The first run gets blocked once by Windows SmartScreen as an "unknown publisher"; click "Run
anyway" to get past it. Removing this prompt requires buying an OV/EV
certificate or going through the Microsoft Store. Neither the runtime installer nor the app
installers are signed. Source: the "what we haven't done" section of `docs/release-packaging.md`.

### TD-004 No auto-update pipeline

`latest.yml` is merely an electron-builder artifact; the runtime never wired up
`electron-updater` — shipping a new version today means copying out the installer again.
Source: the "what we haven't done" section of `docs/release-packaging.md`.

### TD-005 Want the Inno Setup tier of polish

Right now both the runtime and the app installers use NSIS. To get the Inno look (one bilingual
`.isl` for both languages, maximum LZMA2 compression), install Inno Setup 6 locally first
(`winget install JRSoftware.InnoSetup`), then write an `installer/airship.iss` modeled on
wslc-desktop's `wsld.iss`, taking `release/win-unpacked/` as input. Source: the "what we haven't
done" section of `docs/release-packaging.md`.

### TD-006 Memory reclaim with many windows

There is no cap on the window count; eight apps, one window each. The per-window working-set
isolation measurements are in `docs/architecture.md` §3.1 (86~112 MB per window this round); the
cumulative total with all eight open has never been sampled separately. If memory ever genuinely
feels tight, add an "multiple windows of one app" or idle-reclaim policy — right now there is no
symptom that triggers this. Source: `docs/architecture.md` §14.

---

## Apps & capabilities: present in the original, not here yet

All three blocks belong to airship-wsld. They map one-to-one onto the "books not opened yet"
notes in the spec index; this file is authoritative for content.

### TD-008 registry mirror (`registry-mirror`)

Registry path rewriting for mirrors and the rename after pull. Source: the "Books deliberately not
opened during the port" note in `docs/specs/index.md`.

### TD-009 Byte-level live pull progress (`pull-progress`) — this is a capability gap, not a shortcut

The pull card on the images page (IM-040~048) reports elapsed wait plus the raw output received —
no percentage. Why none can be given: the local `wslc 3.0.5.0` emits not a single byte until the
pull finishes — all three channels were measured: piped, everything arrives after 120 s in one
chunk (1635 bytes); redirected to a file, 0 bytes at the 80 s mark; opening a ConPTY pseudo-terminal
myself and reading `wslc` as a full-screen app still delivered everything in one chunk after 485 s
(744 bytes). Per-layer aggregation cannot report either: in the real output the layers reading
`Already exists` never write `Pull complete`, so the denominator stays stuck. On-disk estimation
also fails: images land in a fixed pre-allocated `storage.vhdx` (1006632960 bytes on this machine),
invisible growth.

A real percentage has two routes; neither was taken:

1. **The official container API.** Microsoft Learn's "WSL container" gives the C# surface as
   `Session.PullImageAsync(new PullImageOptions(...))`, whose `options.Progress` callback directly
   carries `CurrentBytes / TotalBytes`; the C surface in `wsl.dev/api-reference` corresponds to
   `WslcPullSessionImage` + `WslcImageProgressMessage{ id, status, detail.currentBytes/totalBytes }`
   (header `wslcsdk.h`, NuGet package `Microsoft.WSL.Containers`). This machine's
   `C:\Program Files\WSL\` contains no such dll/lib/winmd (only the CLI and `wslcsession.exe`), so
   landing it on the Electron side means writing a bridging process that emits progress per line —
   a size bigger than an app's own `backend.ts`.
2. **Download blobs from the registry manifest yourself** (the `skopeo` / `crane` family), then
   `wslc load` into the engine. Progress is naturally your own then.

Where touching it would reach: `src/apps/airship-wsld/backend.ts` (the side that launches `wslc`)
and the pull card in `ImagesView.tsx`. Source: `docs/architecture.md` §14; three channels +
pseudo-terminal measured on 2026-11-28.

### TD-010 airship-wsld's own settings page (`settings`)

This round keeps only the mirror-list keys, through the runtime's
`src/runtime/specs/storage.md`. Source: `docs/specs/index.md`.

---

## Verification gaps & measured findings

### TD-012 EPUB page-turn latency never sampled separately

Right now there is only the "open to first paint" number (see `docs/architecture.md` §3.1 and the
perf lines `just shot` prints). Page turns need their own marker. Source: `docs/architecture.md` §14.

---

## Not doing, reasons kept (do not let these resurface as TODOs)

- **UI language (`i18n`)**: this project ships Chinese only; reskinning and language are the
  runtime's own business.
- **The original's window & navigation books (`shell.md` / `theme.md`)**: the two original books are
  not ported; windows, direct run, and reskinning are governed by the airship runtime's own
  `runtime.md` (SH) and `theme.md` (TH) (see the book index in `docs/specs/index.md`).
