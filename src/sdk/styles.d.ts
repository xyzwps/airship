/**
 * Declaration shim for `import '../styles/airship.css'` (used by ui/host.tsx).
 * The release build runs `tsc`, which does not understand CSS - the import stays verbatim in the
 * artifact, and whoever consumes this SDK is vite (app builds) and vitest (suites), both of which
 * resolve CSS.
 */
declare module '*.css'
