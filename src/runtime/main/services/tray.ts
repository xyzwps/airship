import { Menu, Tray, nativeImage, type NativeImage } from 'electron'
import { join } from 'node:path'
import { log } from './logging'
import { sendTo } from '../windows'
import type { TrayState } from '@airship/contract'

/**
 * Tray.
 *
 * There is exactly one global tray icon, but several apps may want it (e.g. a badge showing
 * today's check-off count). So this records "who currently holds it":
 *   - an app can only clear the tray it holds; it cannot evict someone else's;
 *   - the tray:click produced by clicking the icon goes only to the holding app's window.
 *
 * The badged icon is drawn into a PNG dataURL on the renderer side and passed in — the main
 * process cannot draw text, and hard-coding a bitmap font is not worth it.
 */

interface Holder {
  owner: string
  state: TrayState
}

let tray: Tray | null = null
let holder: Holder | null = null
let bringToFront: (() => void) | null = null

function defaultIcon(): NativeImage {
  const candidates = [
    join(__dirname, '../../assets/tray.png'),
    join(__dirname, '../../../assets/tray.png'),
    join(process.resourcesPath ?? '', 'tray.png')
  ]
  for (const c of candidates) {
    try {
      const img = nativeImage.createFromPath(c)
      if (!img.isEmpty()) return img
    } catch {
      /* try the next candidate */
    }
  }
  return nativeImage.createEmpty()
}

function rebuild(): void {
  if (!holder) return
  if (!tray) {
    tray = new Tray(defaultIcon())
    tray.on('click', () => {
      if (holder?.state.focusOnClick !== false) bringToFront?.()
      // the event goes only to the app holding the tray
      if (holder) sendTo(holder.owner, { kind: 'tray:click' })
    })
  }

  if (holder.state.iconDataUrl) {
    const img = nativeImage.createFromDataURL(holder.state.iconDataUrl)
    if (!img.isEmpty()) tray.setImage(img)
  }

  tray.setToolTip(holder.state.tooltip.slice(0, 120))
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: holder.state.tooltip.slice(0, 60), enabled: false },
      { type: 'separator' },
      { label: 'Open app', click: () => bringToFront?.() },
      { label: 'Quit', click: () => { tray?.destroy(); tray = null; holder = null; process.exit(0) } }
    ])
  )
}

export const trayService = {
  set(owner: string, state: TrayState, onFocus: () => void): void {
    bringToFront = onFocus
    holder = { owner, state }
    try {
      rebuild()
    } catch (err) {
      log.error('runtime', 'failed to set up the tray', { error: String(err) })
    }
  },

  /** Only the holding app can clear the tray; a call from anyone else is a no-op */
  clear(owner: string): void {
    if (!holder || holder.owner !== owner) return
    holder = null
    if (tray) {
      tray.destroy()
      tray = null
    }
  },

  /** On shutdown everything is cleared, owner or not */
  clearForShutdown(): void {
    holder = null
    if (tray) {
      tray.destroy()
      tray = null
    }
  },

  get owner(): string | null {
    return holder?.owner ?? null
  },

  get active(): boolean {
    return tray !== null
  }
}
