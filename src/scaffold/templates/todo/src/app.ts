import type { AppMeta } from '@airship/contract'

/**
 * The app manifest: everything this app looks like from the outside.
 *
 * The backend is not in the manifest: putting a `backend.ts` (or `backend.js`) alongside is what
 * gives the app a backend — convention, not permission. The packing pipeline compiles it into
 * backend.js at the package root, and the runtime starts a process only when that entry is in the package.
 */
export const app: AppMeta = {
  name: '__APP_NAME__',
  description: 'A to-do list whose data the bundled backend persists to a JSON file on disk'
}
