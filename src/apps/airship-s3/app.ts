import type { AppMeta } from '@airship/app-kit'


/**
 * S3: the UI for object storage.
 *
 * Everything network- and disk-related lives in the backend process that ships
 * in the app directory (`backend.ts`, bundled to the app root): the window makes no
 * requests and touches no disk, so since 2026-11-24 this manifest no longer
 * carries the `net` and fs bits — that whole family retired together with its
 * CSP tier and same-origin exemption (see the closing notes in app-model.md and bridge.md).
 *
 * `dialog` only serves "let the user pick a local path" (upload sources, download
 * destinations; creating a folder picks no image); the bytes are read and written
 * by the backend process itself at that path. Copying a temporary link goes
 * through the browser-native clipboard (never the bridge), and `settings` stores
 * the list of sources.
 */
export const app: AppMeta = {
  name: 'Airship S3',
  description: 'Browse buckets and objects on an S3-compatible store: browse, upload, download, preview, delete, copy temporary links',
  // The app fills the whole window itself: the top bar, left rail and table each
  // bring their own padding — host margin on top would be that white border in the window
  flush: true,
  frameless: true,
  defaultWidth: 1180,
  defaultHeight: 760
}
