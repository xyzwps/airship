import { pickCsp } from '../csp.ts'

/**
 * The vite plugin that injects the CSP into the **app entry html**.
 *
 * Apps do not hand-copy the CSP: a permission string written by hand in each app is
 * how an Nth version quietly loses a `worker-src`. It is written once and injected at
 * build time, so after packaging each package's `index.html` really does carry the
 * line (the package owns it) while the source stays single.
 *
 * Only `src/apps/<id>/index.html` is handled: the runtime has no UI of its own and
 * there is no other entry document. Dev gets the localhost variant (react-refresh
 * needs an inline script, and `script-src 'self'` would block it); packaging gets the
 * tightened one. The test is whether ctx carries `bundle` - build does, dev does not.
 * Every window is injected with the same line; the tier that used to branch on the
 * manifest's `net` retired along with the whole `net` family (selection logic in
 * `csp.ts`).
 */

export function airshipCspPlugin(): {
  name: 'airship-csp'
  transformIndexHtml: (html: string, ctx: { filename?: string; bundle?: unknown }) => string
} {
  return {
    name: 'airship-csp',
    transformIndexHtml(html, ctx) {
      const file = ctx.filename ?? ''
      if (!/[\\/]apps[\\/]/.test(file)) return html
      if (/http-equiv="Content-Security-Policy"/i.test(html)) {
        throw new Error(
          `${file}: entry html must not carry its own CSP - src/sdk/csp.ts injects that line at build time (six apps each copying it is how you end up with a fifth version)`
        )
      }
      const csp = pickCsp({ bundle: Boolean(ctx.bundle) })
      const meta = `<meta http-equiv="Content-Security-Policy" content="${csp}" />`
      const injected = html.replace(/(<head[^>]*>)/i, `$1\n    ${meta}`)
      if (injected === html) throw new Error(`${file}: entry html has no <head>, nowhere to inject the CSP`)
      return injected
    }
  }
}
