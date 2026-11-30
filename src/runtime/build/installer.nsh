; The runtime's install location is nailed down (moved to the per-user home directory on 2026-11-26): %USERPROFILE%\.airship\runtime.
; It installs its own copy, no admin required (perMachine: false, PK-035);
; customInit is inserted after initMultiUser (which assigns $INSTDIR per perMachine), so the override here takes effect;
; allowToChangeInstallationDirectory: false removes the directory-picker page, making this line the single source of the directory.
;
; But writing only this line is not enough (hit in practice on 2026-11-26): the assisted wizard's install-mode page
; runs setInstallModePerUser (multiUser.nsh) in its pre-function, and that **reassigns $INSTDIR** — it first reads
; InstallLocation from ${INSTALL_REGISTRY_KEY} (= HKCU\Software\<guid derived from the appId>), and when the key is
; missing it falls back to the default $LOCALAPPDATA\Programs\airship. It runs after customInit, so the welcome page
; read ~\.airship\runtime while the files all landed in AppData\Local\Programs\airship.
; So pin the value it reads as well: this registry key is what the template uses to remember the install path
; (include/installer.nsh writes InstallLocation $INSTDIR after installing); here it is merely pre-written to a fixed value,
; upgrades and history do not count — "it definitely installs into this directory" holds only with these two lines together.
!macro customInit
  StrCpy $INSTDIR "$PROFILE\.airship\runtime"
  WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation" "$PROFILE\.airship\runtime"
!macroend

; Keep only the "current user" tier (2026-11-26): under perMachine: false the assisted wizard always inserts a page
; choosing "for all users / only for the current user" (PAGE_INSTALL_MODE in assistedInstaller.nsh),
; and allowElevation: false only disables that option and appends an English "must run as admin" — the page stays.
; The template spells the hook two ways — the gate !ifmacrodef customInstallmode and the insert !insertmacro customInstallMode —
; but NSIS macro names are case-insensitive, so they are the same macro: defining it twice makes makensis report "macro already exists"; keep one definition.
; With $isForceCurrentInstall set, the page's pre-function goes straight to setInstallModePerUser + Abort:
; that page never appears and UAC_RunElevated is never reached. Otherwise picking "all users" yields the split result of files under $PROFILE but the uninstall entry under HKLM.
; Note that this very page is where $INSTDIR gets reset to the default location (see the customInit note above), so that registry value must be pinned together with it.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

; The welcome page reads the fixed install directory aloud to the user (2026-11-19: the install process must show the install path).
; The directory is still nailed down and not editable (allowToChangeInstallationDirectory: false, PK-035) —
; this page only says "where it installs", it is not a directory-picker page. $INSTDIR was pinned to the fixed path
; by customInit above, so it already holds its value when the welcome page renders. MUI2 is included first by electron-builder's installer.nsi.
!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Install airship runtime"
  !define MUI_WELCOMEPAGE_TEXT "airship runtime is your per-user runtime: install once, every app you own shares it (no admin required).$\r$\n$\r$\nInstall directory (fixed, cannot be changed):$\r$\n$INSTDIR$\r$\n$\r$\nEach app is installed by its own installer into apps\<id> inside the same tree; double-clicking an app shortcut runs it with the airship.exe installed here.$\r$\n$\r$\nClick Next to start the installation."
  !insertmacro MUI_PAGE_WELCOME
!macroend
