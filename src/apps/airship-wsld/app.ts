import type { AppMeta } from '@airship/contract'

export const app: AppMeta = {
  name: 'WSLD',
  description: 'A graphical shell for WSL containers and images: lists, start/stop/delete, logs, and composing run commands',
  // It only recognizes wslc.exe (located by the app-shipped backend); it cannot run on other platforms at all
  platforms: ['windows'],
  // The two-column layout controls its own margins
  flush: true
}
