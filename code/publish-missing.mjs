#!/usr/bin/env node
/**
 * Publish @airship/contract and @airship/cli to npm only when their version is not on the
 * registry yet (safe to re-run in CI). Auth comes from the environment: write
 * `//registry.npmjs.org/:_authToken=<token>` into ~/.npmrc before calling this.
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const publishAll = process.argv.includes('--all')
const targets = [
  { name: '@airship/contract', dir: join(repo, 'src', 'shared', 'contract') },
  { name: '@airship/cli', dir: join(repo, 'src', 'cli') }
]

function run(cmd, args, cwd, capture) {
  return spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    shell: process.platform === 'win32',
    env: process.env
  })
}

for (const target of targets) {
  const pkg = JSON.parse(readFileSync(join(target.dir, 'package.json'), 'utf8'))
  const spec = `${target.name}@${pkg.version}`
  if (!publishAll) {
    const view = run('npm', ['view', spec, 'version'], repo, true)
    if (view.status === 0 && typeof view.stdout === 'string' && view.stdout.trim() !== '') {
      console.log(`skip ${spec}: already on npm`)
      continue
    }
  }
  console.log(`publish ${spec}`)
  const args = ['publish', '--no-git-checks']
  // npm refuses to publish a prerelease without an explicit dist-tag
  const prerelease = pkg.version.split('-')[1]
  if (prerelease) args.push('--tag', prerelease.split('.')[0])
  const pub = run('pnpm', args, target.dir, false)
  if (pub.status !== 0) process.exit(pub.status ?? 1)
}
