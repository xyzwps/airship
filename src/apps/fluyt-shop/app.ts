import type { AppMeta } from '@fluyt/app-kit'

export const app: AppMeta = {
  name: 'Fluyt Shop',
  description: 'Browse, install and manage fluyt apps from the tap',
  platforms: ['windows', 'linux'],
  flush: true,
  frameless: true,
  defaultWidth: 860,
  defaultHeight: 640
}
