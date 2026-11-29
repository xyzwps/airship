/**
 * Sentences only the real runtime says when a package is run directly —
 * neither the bridge interface nor the test double ever reads them, so they
 * do not live in @airship/contract. The booklet pins them verbatim
 * (src/runtime/specs/runtime.md).
 */

/** Started with no package path: read the usage line, open no window */
export const usageLine = (): string =>
  'airship runtime opens no window of its own: hand it a package path (airship.exe <id>.airship), ' +
  'or install an app and use its shortcut.'

/** Another archive already runs under this id: no takeover, name both paths */
export const sameIdDifferentArchive = (id: string, active: string, incoming: string): string =>
  `Another archive already runs under this id: ${id} is using ${active}, this one handed in ${incoming}. ` +
  'Close its window first, then run this one.'

/** Registration verified the entry; unreadable at runtime leaves one explanation — the package was replaced or corrupted */
export const backendEntryUnreadable = (app: string, entry: string): string =>
  `${app} cannot read the backend entry ${entry}: that archive was probably replaced or corrupted — reinstall the app`
