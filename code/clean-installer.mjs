/**
 * Clear the field before packaging: delete the installers left in release/ by the previous run.
 *
 * Why this step must exist: the installer's file name is decided solely by src/runtime/package.json's
 * version, so leaving the version untouched means two packaging runs write the same name. Any run that
 * "did not rewrite the installer" then leaves last time's exe sitting there looking freshly built — this
 * is exactly what was hit in practice:
 *   12:33 dist packaging → 17:36 changed 墨读's icon → 17:40 ran only the unpack step (--dir, which never builds an installer)
 *   → the 12:33 exe in release/ still carried the old icon.png, so installing naturally gave the old icon again.
 * And verify-installer matches by name and checks only the PE header and the NSIS signature — an old
 * package is all-green there, and it even rewrites the .sha256 to the old package's hash, making the
 * corroboration lie along with it.
 *
 * The rule: the installer in release/ always equals the last build — better none than an old one.
 * After clearing, verify-installer reports "no installer package in release/, run just build-runtime
 * first", turning "installed the wrong package" into "cannot install". The deleted exe comes right back
 * on the next dist run — nothing worth preserving.
 *
 * Only the installer family is deleted (exe / .blockmap / .sha256). win-unpacked stays: it is the
 * directory dist unpacks in place as its first step, fully rewritten by electron-builder every time, so
 * there is no impersonation problem.
 *
 * The second tier `apps` is the same thing for another family: before `just installers` builds every
 * app's installer, the old batch in `release/apps/` is deleted first. The roster changes — an app gets
 * removed, or one fails to produce its package this round — and its leftover old exe in
 * `release/apps/` would just as happily impersonate the last build.
 * A standalone `just app-installer <id>` does not go through this tier: it deletes only its own
 * same-named old package (that rule lives inside the generator).
 */
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = dirname(dirname(fileURLToPath(import.meta.url)))
const release = join(repo, 'release')

/** The installer itself, plus its two companion files */
const FAMILIES = {
  runtime: {
    dir: release,
    label: 'release/',
    pattern: /^airship-runtime-Setup-.*-x64\.exe(\.blockmap|\.sha256)?$/,
    redo: 'just build-runtime'
  },
  apps: {
    dir: join(release, 'apps'),
    label: 'release/apps/',
    pattern: /^[a-z0-9-]+-Setup-.+\.exe(\.sha256)?$/,
    redo: 'just installers'
  }
}

const which = process.argv[2] ?? 'runtime'
const family = FAMILIES[which]
if (!family) {
  console.error(`✗ unrecognized family to clean: "${which}" (only ${Object.keys(FAMILIES).join(' / ')})`)
  process.exit(1)
}

if (!existsSync(family.dir)) {
  console.log(`· ${family.label} does not exist, nothing to clean`)
  process.exit(0)
}

const stale = readdirSync(family.dir).filter((name) => family.pattern.test(name))
if (stale.length === 0) {
  console.log(`· no old installer inside ${family.label}`)
  process.exit(0)
}

for (const name of stale) {
  const target = join(family.dir, name)
  try {
    // On Windows a freshly built installer is often briefly held by antivirus/indexing or a still-living instance.
    // rmSync's own retries only cover EPERM/EBUSY: without them "cleaning" becomes an inexplicable crash.
    rmSync(target, { force: true, maxRetries: 5, retryDelay: 250 })
    console.log(`✓ cleared old artifact ${family.label}${name}`)
  } catch (e) {
    console.error(
      `✗ cannot delete ${family.label}${name}: ${e.message}\n` +
        '  most likely the airship from a previous run is still alive, or the installer is held by the indexer/antivirus. ' +
        `Close it and run ${family.redo} once more — better a loud error of absence than an old package passing itself off as new.`
    )
    process.exit(1)
  }
}
