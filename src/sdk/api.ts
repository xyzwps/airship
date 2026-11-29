import type { AirshipBridge, AppApi, AppId } from '@airship/contract'

/**
 * Build the API object for one app window: the bridge plus this app's own identity.
 *
 * The `AppApi` type itself lives in `@airship/contract` (it is part of the contract,
 * and the shared package needs it too); this file only holds how it is constructed -
 * read `window.airship` and attach the id.
 * The id is for the app's own display and logging only and takes no part in any
 * permission decision: identity is resolved by the runtime from the window's
 * `event.sender`, so there is no "pass an id" step on the app side at all.
 */

/**
 * Called by the SDK host. No bridge means the preload failed to load -
 * better to shout here than let optional chaining swallow it into a no-op
 * (this trap has been stepped in, see AGENTS.md).
 */
export function createAirshipApi(
  id: AppId,
  hooks?: { onWindowTitle?(title: string | null): void }
): AppApi {
  const bridge = (globalThis as { airship?: AirshipBridge }).airship
  if (!bridge) {
    throw new Error(
      `window.airship is missing (app ${id}): this package was not opened by the airship runtime, or preload failed to load. ` +
        'The normal entry is the runtime opening a window at `airship://<id>/index.html`; opening this html in a browser directly cannot work.'
    )
  }
  const api = { id, ...bridge } as AppApi
  if (hooks?.onWindowTitle) {
    const setTitle = api.window.setTitle.bind(api.window)
    api.window = {
      ...api.window,
      setTitle: async (title: string | null) => {
        hooks.onWindowTitle?.(title && title.trim() ? title.trim() : null)
        await setTitle(title)
      }
    }
  }
  return api
}
