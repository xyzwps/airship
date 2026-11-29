import { join } from 'node:path'
import { registerPackageAt } from '../main/services/packageRegistry'
import { packageArchivesIn, packageFixtureRoot, writeFixturePackages } from './helpers/packages'

/**
 * Shared test-case rig.
 *
 * Both foundations are laid here:
 *
 *   1. A fake `matchMedia` — jsdom has none, and the theme module uses it to decide
 *      whether "follow system" lands on light or dark (itself a TH booklet contract).
 *      Tests flip `globalThis.__prefersDark` to change the system preference without
 *      touching product code.
 *   2. **An active package table holding the real manifests**. The runtime only runs
 *      packages handed over on the command line (no disk scans), so tests feed it the
 *      same way: write the repo's real manifests as archives, then register them one
 *      by one. Without this step, every case that asks the registry directly —
 *      `paths`, `windows` — comes up empty.
 *
 * Package writing lives in exactly one place: `helpers/packages.ts`. This file once kept
 * an inline copy too; with both in play the root held directories while tests read
 * archives — the registry "quietly stayed empty", the reported line became
 * "Unknown app id: ...", and nobody could see which side of the rig broke.
 * That kind of emptiness is not a failure; it is the hardest red to trace.
 *
 * Only packageRegistry is imported here (nothing touches electron): setup runs before a
 * test file's vi.mock('electron') takes effect, so following the appRegistry chain
 * (logging → paths → electron) would pick up real electron and blow up.
 */

const g = globalThis as unknown as {
  window?: { matchMedia?: (q: string) => MediaQueryList }
  __prefersDark: boolean
}

g.__prefersDark = false

if (typeof g.window !== 'undefined' && !g.window.matchMedia) {
  g.window.matchMedia = (query: string): MediaQueryList => {
    const dark = /prefers-color-scheme:\s*dark/.test(query) ? g.__prefersDark : false
    return {
      matches: dark,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      onchange: null,
      dispatchEvent: () => false
    } as MediaQueryList
  }
}

// Lay the package table first: before any test asks the registry, the repo's real manifests
// are written as archives and registered one by one.
// Registration failure must be loud — an empty table is not a pass (the lesson this pins used
// to live in AP-008; it now sits in the rig itself).
const fixtureRoot = writeFixturePackages(packageFixtureRoot())
for (const name of packageArchivesIn(fixtureRoot)) {
  const { problems } = registerPackageAt(join(fixtureRoot, name))
  if (problems.length > 0) throw new Error(`Fixture package registration failed for ${name}: ${problems.join('; ')}`)
}
