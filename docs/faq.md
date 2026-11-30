# FAQ

## What do I do when `just build` fails at the NSIS step with `spawn UNKNOWN`?

The root cause is most likely **Smart App Control (SAC) being on**: electron-builder's NSIS pipeline
first compiles an unsigned "uninstaller stub" and launches it for a run (
`computeScriptAndSignUninstaller`: compile the stub → run it → only then sign), and SAC blocks this
freshly built unsigned exe, so the spawn fails outright.

How to confirm: Event Viewer → Applications and Services Logs → Microsoft → Windows →
**CodeIntegrity/Operational**, looking for paired 3118 (SAC block detail) + 3077 (enforcement block)
records matching the build attempt's timestamp; the blocked target is a `release\*-Setup-*.exe` stub.
Registry `HKLM\SYSTEM\CurrentControlSet\Control\CI\Policy` with `VerifiedAndReputablePolicyState=1`
means enforcement is on.

Remedies (known public solutions, ordered by cost):

1. **Turn SAC off** (recommended for a dev machine): Windows Security → App & browser control →
   Smart App Control settings, or `start windowsdefender://smartappcontrol`. On recent Windows
   updates it **can be turned back on after being off, no OS reinstall needed** (the official FAQ
   changed its story). No reboot needed after disabling — just rerun `just build`.
2. **Change the build environment**: produce the installers on a machine without SAC, or in CI
   (e.g. a GitHub Actions windows runner).
3. **A fully custom NSIS script** (point `nsis.customScript` at an entire .nsi) makes
   electron-builder skip the stub-launch flow, at the cost of taking over uninstaller generation
   and registration yourself — this repo's `build/installer.nsh` is only an include fragment and
   does not trigger that branch.

Dead ends: SAC has **no per-application allowlist**, and Defender exclusion paths do not apply to it
either (it is a WDAC enforcement layer independent of Defender); code signing cannot save this step —
the stub is launched **before** signing, so it is always in an unsigned state.
