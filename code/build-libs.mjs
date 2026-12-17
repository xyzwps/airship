#!/usr/bin/env node
/**
 * Compile `@airship/contract` into JS + d.ts (dist/).
 *
 * Both the packer and the runtime read the contract through this compiled dist (the
 * package's `exports` points there), so the in-repo resolution and what an external
 * `npm install` gets are one and the same artifact — just pins this step before anything
 * that reads the contract (typecheck / test / packing / compiling the runtime).
 */

import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..')
const TSC_ENTRY = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc')
const TARGETS = [{ pkg: '@airship/contract', dir: join(ROOT, 'src', 'shared', 'contract') }]

for (const { pkg, dir } of TARGETS) {
  const dist = join(dir, 'dist')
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

console.log('build-libs: contract dist is in place')
