/**
 * The CSP for an app package's entry html - **the only copy**.
 *
 * Every package's `index.html` must carry this exact string (the runtime does not
 * inject it on the app's behalf: a package-owned document states its own
 * permissions), and the six app-side suites compare it byte-for-byte against the
 * `content` in each app html (AP-014) - change one side and they go red.
 *
 * `'self'` inside an app window is `airship://<id>` - something in a package may
 * only reference what is in that package. `ipc:` is kept for the preload side of
 * the channel, a legacy spelling; together with `blob:` it does not widen
 * `'self'`.
 *
 * `style-src` needs `blob:`: once the document source moved from `file://` to
 * `airship://<id>`, the stylesheet foliate-js injects into the chapter iframe
 * became `blob:airship://airship-reader/…`, and without `blob:` it is blocked -
 * actually hit during the 2026-11-07 screenshot review, the text rendered but the
 * chapter's own styling was gone. `blob:` only allows blobs created from the same
 * origin, it does not open the door outward.
 * `'unsafe-inline'` stays for the same reason: React inline styles and theme
 * variables depend on it, and tightening it is a separate contract change.
 */
export const AIRSHIP_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' blob: 'unsafe-inline'; " +
  "img-src 'self' blob: data:; font-src 'self' data:; frame-src 'self' blob:; " +
  "connect-src 'self' ipc: blob:; worker-src 'self' blob:;"

/**
 * The development-mode variant: additionally allows `'unsafe-inline'` scripts and
 * ws/http connections to the dev server.
 *
 * `@vitejs/plugin-react` inserts an inline react-refresh preamble into the html
 * under dev, and `script-src 'self'` blocks it - hot reload simply stops working.
 * So dev and packaging use **two** strings, chosen by mode in the one injector
 * (src/sdk/vite/cspPlugin.ts), and the packaging one is always the tightened copy
 * above. The difference between the two exists only inside dev; a built package
 * never carries the dev string.
 */
export const AIRSHIP_CSP_DEV =
  "default-src 'self' http://localhost:* ws://localhost:*; script-src 'self' 'unsafe-inline'; " +
  "style-src 'self' blob: 'unsafe-inline'; img-src 'self' blob: data: http://localhost:*; font-src 'self' data:; " +
  "frame-src 'self' blob:; connect-src 'self' ipc: blob: ws://localhost:* http://localhost:*; worker-src 'self' blob:;"

/**
 * Which of the two applies to a package or a dev run - the single place that decides.
 *
 * One input decides it: `bundle` separates packaging from development (react-refresh
 * needs an inline script). This used to also read `net` from the manifest to pick a
 * looser outbound tier, and that went out with the whole `net` family (note in
 * app-model.md AP-017) - an app that talks to an external service hands the request
 * to its own bundled backend, so the window itself needs no outbound permission.
 */
export function pickCsp(input: { bundle: boolean }): string {
  return input.bundle ? AIRSHIP_CSP : AIRSHIP_CSP_DEV
}
