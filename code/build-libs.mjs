#!/usr/bin/env node
/**
 * Compile the two packages meant for release into JS + d.ts: @airship/contract and @airship/sdk.
 *
 * Why this step is needed inside the repo too: npm's publishConfig does not rewrite exports (measured:
 * the tarball's package.json carries the source paths as-is), so "the published artifact eats dist" and
 * "in-repo resolution" can only be one and the same exports — pointing at dist means the repo must
 * compile dist first. just pins the order (build-libs is a prerequisite of compile / build-apps /
 * typecheck / test), instead of relying on anyone remembering.
 *
 * Both use rewriteRelativeImportExtensions to rewrite the "relative imports carrying .ts extensions" in
 * the sources into .js — that rule (Node cannot resolve a source package without extensions) and this
 * script are two faces of the same thing. The SDK's CSS is not something tsc compiles: it is copied
 * verbatim into dist/styles/, and the import in host.js points exactly there.
 */

import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..')
// Run tsc's entry directly with the current node: on Windows, spawning a .cmd needs a shell (Node's EINVAL rule),
// and build-libs is the road every just step depends on — it should not keep such a platform fork
const TSC_ENTRY = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc')

const TARGETS = [
  { pkg: '@airship/contract', dir: join(ROOT, 'src', 'shared', 'contract') },
  { pkg: '@airship/sdk', dir: join(ROOT, 'src', 'sdk') }
]

for (const { pkg, dir } of TARGETS) {
  const dist = join(dir, 'dist')
  // Clear dist first: stale compiled copies of "files that no longer exist" would sit in the published artifact passing themselves off as new — the same packaging discipline
  rmSync(dist, { recursive: true, force: true })
  const r = spawnSync(process.execPath, [TSC_ENTRY, '-p', join(dir, 'tsconfig.build.json')], { stdio: 'inherit' })
  if (r.status !== 0) {
    console.error(`${pkg} failed to compile (exit code ${r.status})`)
    process.exit(1)
  }
  for (const probe of ['index.js', 'index.d.ts']) {
    if (!existsSync(join(dist, probe))) {
      console.error(`${pkg} compiled but dist/${probe} is missing — the build config and the entry do not line up`)
      process.exit(1)
    }
  }
}

// The SDK's styles are not a compilation product, they are files shipped with the package: copy them over, ./styles.css in exports points exactly at this copy
const stylesTo = join(TARGETS[1].dir, 'dist', 'styles')
mkdirSync(stylesTo, { recursive: true })
cpSync(join(TARGETS[1].dir, 'styles', 'airship.css'), join(stylesTo, 'airship.css'))

console.log('build-libs: contract and sdk dist are in place')
