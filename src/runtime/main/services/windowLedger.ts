/**
 * Window ledger (pure logic).
 *
 * The fact "which app has a live window right now" is extracted here because it grounds three
 * user-visible contracts:
 *   1. Clicking the same app again → focus the existing window, never open a second one;
 *   2. Closing a window → the backend process owned by that app must be torn down with it;
 *   3. Every permission check in the main process starts from "who does this webContents belong to".
 * Buried inside BrowserWindow calls this rule cannot be verified; pulled out it can — the same
 * reason as services/routing.ts.
 *
 * There is **no longer** any reading or writing of window state here: position and size are not
 * recorded at all (criteria in `src/runtime/specs/runtime.md` SH-015/016/018). One stored geometry
 * is impossible to override and can strand the window off-screen on another monitor, and all it
 * buys is "opens in the same place next time"; the content width already comes from the manifest,
 * and letting the system place the window is enough.
 */

/** owner is the app id: the runtime itself has no window */

export interface LedgerWindow {
  contentsId: number
}

export type OpenDecision = 'focus' | 'create'

export class WindowLedger {
  /** owner → the window currently alive for it */
  private byOwner = new Map<string, LedgerWindow>()
  /** webContents.id → owner; every main-process permission check starts here */
  private owners = new Map<number, string>()

  /** Register a window's birth */
  open(owner: string, contentsId: number): void {
    // Keep only the newest window per owner: after a window is destroyed and reopened, the old id must not keep claiming the owner
    const prev = this.byOwner.get(owner)
    if (prev) this.owners.delete(prev.contentsId)
    this.byOwner.set(owner, { contentsId })
    this.owners.set(contentsId, owner)
  }

  /** Window gone: unmap by webContents.id, which releases the ownership */
  close(contentsId: number): string | null {
    const owner = this.owners.get(contentsId) ?? null
    if (owner === null) return null
    this.owners.delete(contentsId)
    if (this.byOwner.get(owner)?.contentsId === contentsId) this.byOwner.delete(owner)
    return owner
  }

  /** Is this owner still alive? */
  live(owner: string): boolean {
    return this.byOwner.has(owner)
  }

  /** What clicking this app should do: focus the existing window or open a new one */
  decision(owner: string): OpenDecision {
    return this.live(owner) ? 'focus' : 'create'
  }

  /** Apps with an open window, in registration order */
  openAppIds(): string[] {
    return [...this.byOwner.keys()]
  }

  /** webContents → owner; a miss means a rogue window */
  ownerOf(contentsId: number): string | null {
    return this.owners.get(contentsId) ?? null
  }
}

/** Taskbar identity: one AppUserModelId per app, so each can be pinned and previewed separately */
export function appUserModelIdFor(owner: string, prefix = 'dev.xyzwp.airship'): string {
  return `${prefix}.${owner}`
}

/**
 * Size to open this app's window at: whatever the manifest states wins; each unset dimension
 * follows the runtime default. The two fields are independent, so "adjust only the width, let
 * the height follow the runtime" is a valid manifest.
 */
export function defaultSizeFor(
  meta: { defaultWidth?: number; defaultHeight?: number },
  base: { width: number; height: number }
): { width: number; height: number } {
  return {
    width: meta.defaultWidth ?? base.width,
    height: meta.defaultHeight ?? base.height
  }
}
