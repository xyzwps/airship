/**
 * Event-delivery routing.
 *
 * Extracted as a pure function so it can be tested: what windowing really buys is isolation, and
 * the last link of that isolation is "backend pushes and tray clicks travel only to the owning
 * window". Buried inside BrowserWindow calls this rule cannot be verified; pulled out it can.
 */

export interface WindowRef {
  contentsId: number
  owner: string
}

/** The windows of one owner; none (app not open) → empty array — events are dropped, never broadcast */
export function targetsFor(owner: string, windows: WindowRef[]): number[] {
  return windows.filter((w) => w.owner === owner).map((w) => w.contentsId)
}
