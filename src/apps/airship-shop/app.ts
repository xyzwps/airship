import type { AppMeta } from '@airship/app-kit'

export const app: AppMeta = {
  name: 'Airship Shop',
  description: 'Browse, install and manage airship apps from the tap',
  platforms: ['windows'],
  flush: true,
  frameless: true,
  defaultWidth: 860,
  defaultHeight: 640
}
