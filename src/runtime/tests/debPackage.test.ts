import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const makeDeb = fileURLToPath(new URL('../../../code/make-deb.mjs', import.meta.url))
const hasDpkgDeb = spawnSync('dpkg-deb', ['--version'], { stdio: 'ignore' }).status === 0
const itLinux = process.platform === 'linux' && hasDpkgDeb ? it : it.skip

function writeExecutable(file: string, text: string): void {
  writeFileSync(file, text, 'utf8')
  chmodSync(file, 0o755)
}

function makeFixture(work: string): { unpacked: string; shop: string; icon: string; out: string } {
  const unpacked = join(work, 'linux-unpacked')
  mkdirSync(join(unpacked, 'resources'), { recursive: true })
  writeExecutable(join(unpacked, 'fluyt-runtime'), '#!/bin/sh\nexit 0\n')
  writeExecutable(join(unpacked, 'chrome-sandbox'), '')
  writeFileSync(join(unpacked, 'resources', 'app.asar'), 'runtime')

  const shop = join(work, 'shop')
  mkdirSync(shop, { recursive: true })
  writeFileSync(
    join(shop, 'fluyt.json'),
    JSON.stringify({ schemaVersion: 1, id: 'fluyt-shop', name: 'Fluyt Shop', version: '0.1.0' })
  )
  writeFileSync(join(shop, 'package.json'), JSON.stringify({ name: 'fluyt-shop', main: 'main.js' }))
  writeFileSync(join(shop, 'main.js'), '')

  const icon = join(work, 'icon.png')
  writeFileSync(icon, 'icon')
  return { unpacked, shop, icon, out: join(work, 'out') }
}

describe('Linux runtime .deb', () => {
  itLinux('builds the system package and seeds Shop per user on first launch', () => {
    const work = mkdtempSync(join(tmpdir(), 'fluyt-deb-package-'))
    try {
      const { unpacked, shop, icon, out } = makeFixture(work)
      const build = spawnSync(
        process.execPath,
        [
          makeDeb,
          '--unpacked',
          unpacked,
          '--shop',
          shop,
          '--icon',
          icon,
          '--out',
          out,
          '--version',
          '0.5.0-rc1'
        ],
        { encoding: 'utf8' }
      )
      expect(build.status, `${build.stderr}\n${build.stdout}`).toBe(0)
      const deb = join(out, 'fluyt-runtime_0.5.0~rc1_amd64.deb')
      expect(existsSync(deb)).toBe(true)

      const dpkg = (args: string[]) =>
        spawnSync('dpkg-deb', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      expect(dpkg(['-f', deb, 'Package']).stdout.trim()).toBe('fluyt-runtime')
      expect(dpkg(['-f', deb, 'Version']).stdout.trim()).toBe('0.5.0~rc1')
      expect(dpkg(['-f', deb, 'Architecture']).stdout.trim()).toBe('amd64')

      const listing = dpkg(['--contents', deb])
      expect(listing.status, listing.stderr).toBe(0)
      const names = listing.stdout
        .split(/\r?\n/)
        .map((line) => {
          const m = / \.\/(.+?)(?: -> .*)?$/.exec(line)
          return m ? m[1] : ''
        })
        .filter((name) => name !== '')
      for (const path of [
        'opt/fluyt/fluyt-runtime',
        'opt/fluyt/resources/app.asar',
        'usr/bin/fluyt-runtime',
        'usr/bin/fluyt-shop',
        'usr/share/fluyt/fluyt-shop/fluyt.json',
        'usr/share/applications/fluyt-fluyt-shop.desktop',
        'usr/share/icons/hicolor/256x256/apps/fluyt-runtime.png'
      ]) {
        expect(names).toContain(path)
      }
      expect(names.some((name) => /(^|\/)install\.sh$/.test(name))).toBe(false)
      expect(names.some((name) => name.startsWith('opt/fluyt/fluyt-shop'))).toBe(false)

      const extracted = join(work, 'extracted')
      expect(dpkg(['-x', deb, extracted]).status).toBe(0)
      expect(readlinkSync(join(extracted, 'usr', 'bin', 'fluyt-runtime'))).toBe('/opt/fluyt/fluyt-runtime')
      expect(readFileSync(join(extracted, 'usr', 'share', 'applications', 'fluyt-fluyt-shop.desktop'), 'utf8')).toContain(
        'Exec=/usr/bin/fluyt-shop'
      )

      const home = join(work, 'home')
      const argsFile = join(work, 'runtime-args.txt')
      const fakeRuntime = join(work, 'fake-runtime.sh')
      writeExecutable(fakeRuntime, '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$FLUYT_TEST_ARGS"\n')
      const env = {
        ...process.env,
        FLUYT_HOME: home,
        FLUYT_SHOP_SEED: join(extracted, 'usr', 'share', 'fluyt', 'fluyt-shop'),
        FLUYT_RUNTIME: fakeRuntime,
        FLUYT_TEST_ARGS: argsFile
      }
      const wrapper = join(extracted, 'usr', 'bin', 'fluyt-shop')
      const first = spawnSync(wrapper, [], { env, encoding: 'utf8' })
      expect(first.status, first.stderr).toBe(0)

      const shopDir = join(home, 'apps', 'fluyt-shop')
      expect(existsSync(join(shopDir, 'fluyt.json'))).toBe(true)
      expect(existsSync(join(shopDir, 'main.js'))).toBe(true)
      expect(readFileSync(argsFile, 'utf8').trim().split('\n')[0]).toBe(shopDir)

      writeFileSync(join(shopDir, 'keep.txt'), 'existing shop')
      writeFileSync(join(env.FLUYT_SHOP_SEED, 'new-seed.txt'), 'new seed')
      const second = spawnSync(wrapper, [], { env, encoding: 'utf8' })
      expect(second.status, second.stderr).toBe(0)
      expect(readFileSync(join(shopDir, 'keep.txt'), 'utf8')).toBe('existing shop')
      expect(existsSync(join(shopDir, 'new-seed.txt'))).toBe(false)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})
