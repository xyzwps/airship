; The runtime's install location is nailed down (moved to the per-user home directory on 2026-11-26): %USERPROFILE%\.fluyt\runtime.
; It installs its own copy, no admin required (perMachine: false, PK-035);
; customInit is inserted after initMultiUser (which assigns $INSTDIR per perMachine), so the override here takes effect;
; allowToChangeInstallationDirectory: false removes the directory-picker page, making this line the single source of the directory.
;
; But writing only this line is not enough (hit in practice on 2026-11-26): the assisted wizard's install-mode page
; runs setInstallModePerUser (multiUser.nsh) in its pre-function, and that **reassigns $INSTDIR** — it first reads
; InstallLocation from ${INSTALL_REGISTRY_KEY} (= HKCU\Software\<guid derived from the appId>), and when the key is
; missing it falls back to the default $LOCALAPPDATA\Programs\fluyt. It runs after customInit, so the welcome page
; read ~\.fluyt\runtime while the files all landed in AppData\Local\Programs\fluyt.
; So pin the value it reads as well: this registry key is what the template uses to remember the install path
; (include/installer.nsh writes InstallLocation $INSTDIR after installing); here it is merely pre-written to a fixed value,
; upgrades and history do not count — "it definitely installs into this directory" holds only with these two lines together.
!macro customInit
  StrCpy $INSTDIR "$PROFILE\.fluyt\runtime"
  WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation" "$PROFILE\.fluyt\runtime"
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
; Since 2026-11-30 the prose ships as a LangString pair per sentence: the language dialog (electron-builder.yml
; installerLanguages: zh_CN + en) picks what is read; a silent run shows no dialog and speaks the default.
; Numeric language ids (1033 English, 2052 Simplified Chinese) stand in for the ${LANG_*} defines — the
; electron-builder template expands this macro before the !insertmacro MUI_LANGUAGE lines, where those
; constants do not exist yet (the builder's own messages.nsh generator emits numeric lcid for the same reason).
!macro customWelcomePage
  LangString FLUYT_WELCOME_TITLE 1033 "Install Fluyt Runtime"
  LangString FLUYT_WELCOME_TITLE 2052 "安装 Fluyt Runtime"
  LangString FLUYT_WELCOME_TEXT 1033 "Fluyt Runtime is your per-user runtime: install once, every app you own shares it (no admin required).$\r$\n$\r$\nInstall directory (fixed, cannot be changed):$\r$\n$INSTDIR$\r$\n$\r$\nFluyt Shop is installed with it into apps\fluyt-shop (an existing Shop is kept); open Fluyt Shop to browse and install other apps, and double-click any app shortcut to run it with the Fluyt Runtime.exe installed here.$\r$\n$\r$\nClick Next to start the installation."
  LangString FLUYT_WELCOME_TEXT 2052 "Fluyt Runtime 是你这台机器按用户共用的运行时：装一次，你名下的所有应用都共用它（不需要管理员）。$\r$\n$\r$\n安装目录（固定，不可更改）：$\r$\n$INSTDIR$\r$\n$\r$\nFluyt Shop 会一并装进 apps\fluyt-shop（已有的 Shop 会保留）；打开 Fluyt Shop 可以浏览并安装其他应用，双击应用快捷方式就会用装在这里的 Fluyt Runtime.exe 运行它。$\r$\n$\r$\n点击「下一步」开始安装。"
  !define MUI_WELCOMEPAGE_TITLE "$(FLUYT_WELCOME_TITLE)"
  !define MUI_WELCOMEPAGE_TEXT "$(FLUYT_WELCOME_TEXT)"
  !insertmacro MUI_PAGE_WELCOME
!macroend

; First install of Fluyt Shop: the built Shop directory rides along in the runtime package
; (win.extraFiles → $INSTDIR\fluyt-shop) and is moved into %USERPROFILE%\.fluyt\apps\fluyt-shop
; when no Shop is installed yet. An existing Shop is kept (Shop updates itself) and the payload
; is removed from the runtime directory so apps stay solely under apps\. Shop's shortcuts use
; the same target and argument shape as shop-managed apps; only the runtime's own NSIS
; shortcuts stay off (electron-builder.yml).
!macro customInstall
  CreateDirectory "$PROFILE\.fluyt\apps"
  IfFileExists "$INSTDIR\fluyt-shop\fluyt.json" 0 fluyt_shop_cleanup
  IfFileExists "$PROFILE\.fluyt\apps\fluyt-shop\fluyt.json" fluyt_shop_cleanup 0
  RMDir /r "$PROFILE\.fluyt\apps\fluyt-shop"
  Rename "$INSTDIR\fluyt-shop" "$PROFILE\.fluyt\apps\fluyt-shop"
fluyt_shop_cleanup:
  RMDir /r "$INSTDIR\fluyt-shop"

  IfFileExists "$PROFILE\.fluyt\apps\fluyt-shop\fluyt.json" 0 fluyt_shop_shortcuts_done
  IfFileExists "$PROFILE\.fluyt\apps\fluyt-shop\icon.ico" 0 fluyt_shop_noicon
  CreateShortcut "$DESKTOP\Fluyt Shop.lnk" "$INSTDIR\Fluyt Runtime.exe" '"$PROFILE\.fluyt\apps\fluyt-shop"' "$PROFILE\.fluyt\apps\fluyt-shop\icon.ico"
  CreateShortcut "$SMPROGRAMS\Fluyt Shop.lnk" "$INSTDIR\Fluyt Runtime.exe" '"$PROFILE\.fluyt\apps\fluyt-shop"' "$PROFILE\.fluyt\apps\fluyt-shop\icon.ico"
  Goto fluyt_shop_shortcuts_done
fluyt_shop_noicon:
  CreateShortcut "$DESKTOP\Fluyt Shop.lnk" "$INSTDIR\Fluyt Runtime.exe" '"$PROFILE\.fluyt\apps\fluyt-shop"'
  CreateShortcut "$SMPROGRAMS\Fluyt Shop.lnk" "$INSTDIR\Fluyt Runtime.exe" '"$PROFILE\.fluyt\apps\fluyt-shop"'
fluyt_shop_shortcuts_done:
!macroend

; Uninstalling the runtime removes Shop's shortcuts (apps\fluyt-shop and data stay put, like
; every other app directory). Reinstalling the runtime restores the shortcuts.
!macro customUnInstall
  Delete "$DESKTOP\Fluyt Shop.lnk"
  Delete "$SMPROGRAMS\Fluyt Shop.lnk"
!macroend
