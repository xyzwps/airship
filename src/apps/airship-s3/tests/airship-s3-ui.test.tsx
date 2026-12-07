// @vitest-environment jsdom
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TestAirship, mountUi, type Mount } from '@airship/sdk/testing'
import S3App from '../s3App.tsx'
import { app } from '../app.ts'
import { version as appVersion } from '../package.json'
import { CURRENT_KEY, SOURCES_KEY, type Source } from '../connection.ts'
import { handle as backendHandle, type BackendIo } from '../backendStore.ts'
import { FakeS3, type Content, type SeedObject } from './helpers/fakeS3.ts'

/**
 * The shadow of the OS book: which sentence is readable on screen, what a click becomes.
 *
 * Since 2026-11-24, when the transport family moved into the package's own backend, the
 * ground under these tests is the same `backendStore.handle` wired to `TestAirship`'s backend
 * double — the app-side `backend.invoke` calls run through real business code; the network
 * side is the fake endpoint really listening on 127.0.0.1 in `helpers/fakeS3.ts` (signing,
 * multipart, XML parsing all run verbatim; swapping `globalThis.fetch` would catch nothing:
 * in tests the SDK picks the Node transport tier), and the disk side is the double's
 * in-memory volume (`volumeIo`).
 *
 * The browser transport — the one the packaged window actually uses — is not verified here;
 * that is `just shot` against a real RustFS: upload, listing, details, and the Chinese-text
 * preview are all visible in those screenshots.
 */

const MB = 1024 * 1024

interface OpenOptions {
  seed?: Record<string, Record<string, SeedObject>>
  files?: Record<string, Content>
  picks?: Array<string[] | string | null>
  /** drop-name → local-path lookup fed to `files.pathFor`; a name missing from the table resolves to the empty string */
  dropPaths?: Record<string, string>
  /** how long the backend waits before reading a byte range locally — leaves a window for the "transfer under way" criteria */
  ioDelay?: number
  /** a connection for this fake endpoint already stored in settings; omitting it means "first launch" */
  stored?: boolean
  /** the name that source carries in the list */
  name?: string
  confirm?: boolean
}

interface Opened {
  m: Mount
  fake: TestAirship
  s3: FakeS3
  /** the fake endpoint's address — what the top bar reads out */
  endpoint: string
  host: string
  /** the single stored source (name and keys minted by open) */
  source: Source
  /** bytes a download wrote: destination path → count (big objects keep no real bytes; the number is judged here) */
  written: Map<string, number>
}

const stoppers: Array<() => Promise<void>> = []
const mounts: Mount[] = []

/**
 * What the backend's disk-touching calls see on the in-memory volume: uploads read local
 * bytes by path from here, downloads write back into it when done.
 * Beyond 4 MB only the count is kept (staging a 300 MB download without allocating it —
 * OS-064 judges the number); a cut-line abort clears the destination — the same shape as the
 * real backend's "no half-written files left behind" (OS-063).
 */
function volumeIo(fake: TestAirship, written: Map<string, number>, ioDelay = 0): BackendIo {
  const bytesOf = (p: string): Uint8Array | null => {
    const hit = fake.vol.get(p)
    if (hit === undefined) return null
    return typeof hit === 'string' ? Buffer.from(hit, 'utf8') : hit
  }
  return {
    fileSize: async (p) => (p === '' ? null : (bytesOf(p)?.byteLength ?? null)),
    readRange: async (p, start, length) => {
      if (ioDelay > 0) await new Promise((r) => setTimeout(r, ioDelay))
      const b = bytesOf(p)
      if (b === null) throw new Error(`Cannot read file: ${p}`)
      return b.slice(start, start + Math.max(0, Math.min(length, b.byteLength - start)))
    },
    sink: (p) => {
      const parts: Uint8Array[] = []
      let total = 0
      return {
        append: async (chunk) => {
          parts.push(chunk)
          total += chunk.byteLength
        },
        finish: async () => {
          written.set(p, total)
          if (total <= 4 * MB) {
            const merged = new Uint8Array(total)
            let at = 0
            for (const x of parts) {
              merged.set(x, at)
              at += x.byteLength
            }
            fake.seed(p, merged)
          }
          return total
        },
        abort: async () => {
          written.delete(p)
          fake.vol.delete(p)
        }
      }
    }
  }
}

/** the wiring between the runtime double and the real business backend: network at the fake endpoint, disk on the in-memory volume */
function newFake(
  options: { files?: Record<string, Content>; picks?: Array<string[] | string | null>; dropPaths?: Record<string, string>; ioDelay?: number } = {}
): { fake: TestAirship; written: Map<string, number> } {
  const written = new Map<string, number>()
  let io!: BackendIo
  const fake = new TestAirship({
    id: app.id,
    files: options.files,
    picks: options.picks,
    dropPaths: options.dropPaths,
    backend: (method, payload, ctl) => backendHandle(method, payload, io, ctl.event)
  })
  io = volumeIo(fake, written, options.ioDelay ?? 0)
  return { fake, written }
}

async function open(options: OpenOptions = {}): Promise<Opened> {
  const s3 = new FakeS3(options.seed ?? { demo: {}, archive: {} })
  const endpoint = await s3.start()
  stoppers.push(() => s3.stop())
  const host = new URL(endpoint).host

  const { fake, written } = newFake({
    files: options.files,
    picks: options.picks,
    dropPaths: options.dropPaths,
    ioDelay: options.ioDelay
  })
  const source: Source = {
    name: options.name ?? '本机',
    endpoint,
    region: 'us-east-1',
    accessKeyId: 'rustfsadmin',
    secretAccessKey: 'rustfsadmin'
  }
  if (options.stored !== false) {
    fake.settingsStore[SOURCES_KEY] = [source]
    fake.settingsStore[CURRENT_KEY] = source.name
  }

  const m = await mountUi(<S3App api={fake.api} />, { fake, confirm: options.confirm })
  mounts.push(m)
  await quiet(m)
  return { m, fake, s3, endpoint, host, source, written }
}

/** first launch: not one source stored, the connection card lying open */
async function openFresh(options: Omit<OpenOptions, 'stored'> = {}): Promise<Opened> {
  return open({ ...options, stored: false })
}

afterEach(async () => {
  // act around the teardown: a still-open shared menu/picker holds its panel on the document (portal),
  // and React must finish its removal work before the harness sweeps the body clean
  for (const m of mounts.splice(0)) await act(async () => m.unmount())
  for (const stop of stoppers.splice(0)) await stop()
  vi.unstubAllGlobals()
})

/**
 * Wait until the app has finished talking.
 *
 * Every in-flight sentence the UI reads out leads with one of these verbs (Listing…,
 * Uploading…, Downloading…, Renaming…, Fetching…) and no sentence that stays on screen
 * does — so a readable verb means a request is still on the road; gone means go.
 * A fixed number of polls either runs so slow the test hits its timeout (after which this
 * async chain keeps running and muddies the next test) or runs so short it cannot cover one
 * real send-request → receive-response → parse chain.
 */
async function quiet(m: Mount): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10))
    })
    if (!/Listing|Uploading|Downloading|Renaming|Fetching/.test(m.text())) break
  }
  await m.settle(2)
}

/** wait until that sentence shows up on screen (a multipart upload of a big file is far slower than one listing; polls alone cannot span it) */
async function until(m: Mount, done: () => boolean, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for the UI. Currently readable: ${m.text().slice(0, 200)}`)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25))
    })
  }
  await quiet(m)
}

async function tap(m: Mount, selector: string): Promise<void> {
  await m.pressIn(selector)
  await quiet(m)
}

/** where that sentence lives now: visible text, or some button's tooltip / accessible name (after the iconification, the latter) */
function hasLabel(m: Mount, label: string): boolean {
  return m.has(label) || m.find(`[title="${label}"], [aria-label="${label}"]`) !== null
}

async function tapText(m: Mount, label: string): Promise<void> {
  const el = m.find(`button[title="${label}"], button[aria-label="${label}"]`)
  if (!el) {
    // buttons that still carry visible text (the 「Add source」 row in the source menu)
    await m.press(label)
    await quiet(m)
    return
  }
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await quiet(m)
}

async function fill(m: Mount, where: string, value: string): Promise<void> {
  await m.type(where, value)
  await quiet(m)
}

/** enter a bucket and wait for the listing to draw */
async function enter(m: Mount, bucket: string): Promise<void> {
  await tap(m, `[data-test="bucket:${bucket}"]`)
}

/** how many object rows and directory rows the table holds */
function objectRows(m: Mount): number {
  return m.container.querySelectorAll('[data-test^="row:"]').length
}

function prefixRows(m: Mount): number {
  return m.container.querySelectorAll('[data-test^="dir:"]').length
}

/** the object pile the paging family uses: 600 keys overshoot one 500-key batch — exactly "the endpoint truncated a batch" */
function manyObjects(n: number): Record<string, SeedObject> {
  const out: Record<string, SeedObject> = {}
  for (let i = 1; i <= n; i += 1) out[`k${String(i).padStart(3, '0')}.txt`] = { body: 'x', type: 'text/plain' }
  return out
}

/** the OS-060 level: n directories of `files` keys each — the fake endpoint counts keys like the real one, so a 500-key batch fits only a few directories */
function dirLayer(n: number, files: number): Record<string, SeedObject> {
  const out: Record<string, SeedObject> = {}
  for (let i = 1; i <= n; i += 1) {
    const d = `d${String(i).padStart(3, '0')}/`
    for (let f = 0; f < files; f += 1) out[`${d}f${f}.txt`] = { body: 'x', type: 'text/plain' }
  }
  return out
}

function pageText(m: Mount): string {
  return m.field('page')?.textContent ?? ''
}

function disabledOf(m: Mount, test: string): boolean {
  return (m.field(test) as HTMLButtonElement | null)?.disabled !== false
}

/** the text content of that object on the fake endpoint now (empty string if there is no such object) */
function textOf(s3: FakeS3, bucket: string, key: string): string {
  const stored = s3.object(bucket, key)
  return stored === undefined ? '' : new TextDecoder().decode(stored.bytes)
}

/** are the five fields on screen (folding the modal means pulling them off the tree) */
function cardIsOpen(m: Mount): boolean {
  return m.find('#s3-sk') !== null
}

/**
 * The file the drop family drags in: in a real window the drop event hands over exactly this,
 * and the app only uses it to look up the local path (`files.pathFor`; the double answers
 * from the name table) — the bytes are read by the backend from that path, so the content
 * here is for show.
 */
function droppedFile(name: string, body = 'x'): File {
  return new File([body], name, { type: 'text/plain' })
}

/**
 * A file hovering in the window, not yet released.
 *
 * The SDK's `dragOver` carries no dataTransfer (it covers the "hovering" tier), and this
 * family is precisely about the "the drag carries files" check — so this hangs on an event
 * with only types; how the browser delivers it is not a criterion.
 */
async function dragFilesOver(m: Mount): Promise<void> {
  await act(async () => {
    const ev = new Event('dragover', { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'dataTransfer', { value: { types: ['Files'], dropEffect: '' } })
    m.container.dispatchEvent(ev)
  })
  await m.settle(2)
}

describe('Connection: five fields and what they remember', () => {
  it('OS-001 First launch lays out the five fields', async () => {
    const { m } = await openFresh()
    expect(m.text()).toContain('No endpoint connected yet')
    for (const id of ['s3-name', 's3-endpoint', 's3-region', 's3-ak', 's3-sk']) {
      expect(m.find(`#${id}`), `missing input #${id}`).not.toBeNull()
    }
  })

  it('OS-002 A malformed endpoint is explained in place; not one request goes out', async () => {
    const { m, s3 } = await openFresh()
    await fill(m, 's3-name', '家里的')
    await fill(m, 's3-endpoint', 'localhost:9000')
    await fill(m, 's3-ak', 'rustfsadmin')
    await fill(m, 's3-sk', 'rustfsadmin')
    await tapText(m, 'Connect')

    expect(m.text()).toContain('The endpoint must start with http:// or https://, got localhost:9000')
    expect(s3.requests.length).toBe(0)
  })

  it('OS-003 Whatever is missing is named as such', async () => {
    const { m, s3, endpoint } = await openFresh()
    await fill(m, 's3-name', '家里的')
    await fill(m, 's3-endpoint', endpoint)
    await fill(m, 's3-sk', 'rustfsadmin')
    await tapText(m, 'Connect')

    expect(m.text()).toContain('The Access Key is empty')
    expect(s3.requests.length).toBe(0)
  })

  it('OS-004 After connecting, the source button in the top bar reads the source\'s name', async () => {
    const { m, s3, endpoint } = await openFresh()
    await fill(m, 's3-name', '家里的')
    await fill(m, 's3-endpoint', endpoint)
    await fill(m, 's3-ak', 'rustfsadmin')
    await fill(m, 's3-sk', 'rustfsadmin')
    await tapText(m, 'Connect')

    expect(m.field('sources-toggle')?.textContent).toContain('家里的')
    // that row in the column reads just the name — the host left the row (2026-11-22, he named it for removal)
    await tap(m, '[data-test="sources-toggle"]')
    expect(m.field('pick:家里的')?.textContent).toContain('家里的')

    expect(m.has('demo')).toBe(true)
    expect(m.has('archive')).toBe(true)
    expect(s3.requests.some((r) => r.method === 'GET' && r.path === '/')).toBe(true)
  })

  it('OS-005 All five are remembered; reopening connects straight through', async () => {
    const first = await openFresh()
    await fill(first.m, 's3-name', '家里的')
    await fill(first.m, 's3-endpoint', first.endpoint)
    await fill(first.m, 's3-ak', 'rustfsadmin')
    await fill(first.m, 's3-sk', 'rustfsadmin')
    await tapText(first.m, 'Connect')
    expect(first.fake.settingsStore[SOURCES_KEY]).toMatchObject([
      { name: '家里的', endpoint: first.endpoint, secretAccessKey: 'rustfsadmin' }
    ])
    expect(first.fake.settingsStore[CURRENT_KEY]).toBe('家里的')
    await act(async () => first.m.unmount())

    // reopen with the same settings: the five fields must not lie out again
    const again = await open({ name: '家里的' })
    expect(hasLabel(again.m, 'Connect')).toBe(false)
    expect(again.m.has('demo')).toBe(true)

    // reopen the card — the five fields still hold those same five values
    await tapText(again.m, 'Connection settings')
    const values = ['s3-name', 's3-endpoint', 's3-region', 's3-ak', 's3-sk'].map(
      (id) => ((again.m.find(`#${id}`) as HTMLInputElement).value)
    )
    expect(values).toEqual(['家里的', again.endpoint, 'us-east-1', 'rustfsadmin', 'rustfsadmin'])
  })

  it('OS-039 Esc or a click outside the card folds it away', async () => {
    const { m } = await open()
    await tapText(m, 'Connection settings')
    expect(cardIsOpen(m)).toBe(true)
    await m.key('Escape')
    expect(cardIsOpen(m)).toBe(false)
    expect(m.field('sources-toggle')?.textContent).toContain('本机')
    expect(m.has('demo')).toBe(true)

    await tapText(m, 'Connection settings')
    await tap(m, '[data-test="modal-backdrop"]')
    expect(cardIsOpen(m)).toBe(false)
  })

  it('OS-040 With no source at all, the five fields cannot be folded away', async () => {
    const { m } = await openFresh()
    expect(cardIsOpen(m)).toBe(true)
    await m.key('Escape')
    expect(cardIsOpen(m)).toBe(true)
    await tap(m, '[data-test="modal-backdrop"]')
    expect(cardIsOpen(m)).toBe(true)
    // cannot fold is not cannot proceed: the five fields stay open, ready for the next entry
    expect(hasLabel(m, 'Connect')).toBe(true)
  })
})

describe('The endpoint\'s words become a sentence a person can act on', () => {
  it('OS-006 A refused key reads as a refused key, not as endpoint-internal talk', async () => {
    const { m, s3 } = await open()
    s3.denyAll = true
    await tapText(m, 'Refresh')

    expect(m.text()).toContain('The endpoint rejected this key (403)')
    expect(m.text()).not.toContain('AccessDenied')
  })

  it('OS-007 Nobody answering reads as "cannot reach"', async () => {
    const dead = new FakeS3({ demo: {} })
    const endpoint = await dead.start()
    await dead.stop()

    const { fake } = newFake()
    fake.settingsStore[SOURCES_KEY] = [{ name: '关掉的', endpoint, region: 'us-east-1', accessKeyId: 'k', secretAccessKey: 's' }]
    fake.settingsStore[CURRENT_KEY] = '关掉的'
    const m = await mountUi(<S3App api={fake.api} />, { fake })
    mounts.push(m)
    await quiet(m)

    expect(m.text()).toContain('Cannot reach the endpoint (')
    expect(m.has('demo')).toBe(false)
  })
})

describe('One level of objects: directories first, all reachable', () => {
  const seed: Record<string, Record<string, SeedObject>> = {
    demo: {
      'logs/2026-11/run.txt': { body: '十一月那一份\n', type: 'text/plain; charset=utf-8' },
      'logs/2026-10/run.txt': { body: '十月那一份\n', type: 'text/plain; charset=utf-8' },
      '说明.txt': { body: '对象存储的中文文本。\n第二行也在这一段里。\n', type: 'text/plain; charset=utf-8' },
      'pic.png': { body: new Uint8Array([137, 80, 78, 71]), type: 'image/png' },
      'a.zip': { body: new Uint8Array(64), type: 'application/zip' }
    },
    archive: {},
    empty: {}
  }

  it('OS-008 Selecting a bucket lists the level under its root', async () => {
    const { m } = await open({ seed })
    await enter(m, 'demo')

    expect(prefixRows(m)).toBe(1)
    expect(m.field('dir:logs/')?.textContent).toBe('logs/')
    // directory rows sort before object rows
    expect(m.container.querySelector('tbody tr')?.textContent).toContain('logs/')
    expect(objectRows(m)).toBe(3)
    expect(m.has('说明.txt')).toBe(true)
    expect(m.text()).toContain('62 B')
    // times read out in the machine's own timezone, so only the day is pinned (the hour moves with the machine — not a criterion)
    expect(m.text()).toContain('2026-11-08')
  })

  it('OS-009 Entering a directory and returning are two faces of the same level', async () => {
    const { m } = await open({ seed })
    await enter(m, 'demo')
    await tap(m, '[data-test="dir:logs/"]')
    // under logs/ there are two more directory levels and no objects hanging directly on this one
    expect(prefixRows(m)).toBe(2)
    expect(objectRows(m)).toBe(0)
    expect(m.has('2026-11/')).toBe(true)
    expect(m.text()).toContain('demo / logs/')

    await tap(m, '[data-test="crumb:-1"]')
    expect(objectRows(m)).toBe(3)
    expect(prefixRows(m)).toBe(1)
  })

  it('OS-010 An empty slot says so plainly', async () => {
    const { m } = await open({ seed: { demo: { 'logs/': { body: '' } }, archive: {} } })
    await enter(m, 'demo')
    await tap(m, '[data-test="dir:logs/"]')
    expect(m.text()).toContain('Nothing in here')
  })

  it('OS-033 A freshly created directory holds a row too, and entering it is empty', async () => {
    const { m, s3 } = await open({ seed })
    await enter(m, 'demo')
    await tapText(m, 'New directory')
    await fill(m, 's3-newdir', 'pic')
    await tapText(m, 'Create')

    const marker = s3.object('demo', 'pic/')
    expect(marker, 'the endpoint has no zero-byte marker ending with a slash').toBeDefined()
    expect(marker!.bytes.byteLength).toBe(0)
    expect(m.field('dir:pic/')?.textContent).toBe('pic/')

    await tap(m, '[data-test="dir:pic/"]')
    expect(m.text()).toContain('Nothing in here')
  })

  it('OS-034 A directory name with a slash, or empty, is refused in place', async () => {
    const { m, s3 } = await open({ seed })
    await enter(m, 'demo')
    const keys = (): number => [...s3.buckets.values()].reduce((n, dir) => n + dir.size, 0)
    const before = keys()

    await tapText(m, 'New directory')
    await fill(m, 's3-newdir', 'a/b')
    await tapText(m, 'Create')
    expect(m.text()).toContain('Do not put a slash in the directory name; create one level at a time')

    await fill(m, 's3-newdir', '')
    await tapText(m, 'Create')
    expect(m.text()).toContain('The directory name is empty')
    expect(keys()).toBe(before)
  })

  it('OS-035 Do not create a second directory of a name this level already has', async () => {
    const { m, s3 } = await open({ seed })
    await enter(m, 'demo')
    expect(m.has('logs/')).toBe(true)

    await tapText(m, 'New directory')
    await fill(m, 's3-newdir', 'logs')
    await tapText(m, 'Create')

    expect(m.text()).toContain('This level already has a directory named logs')
    expect(s3.requests.some((r) => r.method === 'PUT')).toBe(false)
  })

  it('OS-036 Deleting an empty directory retires its row', async () => {
    const { m, s3 } = await open({ seed: { demo: { 'pic/': { body: '' } }, archive: {} }, confirm: true })
    await enter(m, 'demo')
    expect(m.has('pic/')).toBe(true)
    await tap(m, '[data-test="rmdir:pic/"]')

    expect(s3.object('demo', 'pic/')).toBeUndefined()
    expect(m.container.querySelectorAll('[data-test="dir:pic/"]').length).toBe(0)
    expect(m.text()).toContain('Deleted directory pic')
  })

  it('OS-037 With objects inside, only the marker is deleted', async () => {
    const { m, s3 } = await open({
      seed: { demo: { 'logs/': { body: '' }, 'logs/run.txt': { body: '一份日志\n', type: 'text/plain' } }, archive: {} },
      confirm: true
    })
    await enter(m, 'demo')
    await tap(m, '[data-test="rmdir:logs/"]')

    expect(s3.object('demo', 'logs/')).toBeUndefined()
    expect(textOf(s3, 'demo', 'logs/run.txt')).toBe('一份日志\n')
    // the marker is gone but the row stays — the cell rolled up from the objects inside
    expect(m.container.querySelectorAll('[data-test="dir:logs/"]').length).toBe(1)
    expect(m.text()).toContain('The directory marker of logs is gone; it still holds objects, so the row stays')
  })

  it('OS-038 A directory inferred from objects has no marker to delete', async () => {
    const { m, s3 } = await open({ seed: { demo: { 'logs/run.txt': { body: '一份日志\n', type: 'text/plain' } }, archive: {} }, confirm: true })
    await enter(m, 'demo')
    await tap(m, '[data-test="rmdir:logs/"]')

    expect(m.text()).toContain('logs is a directory inferred from the objects inside it; there is no separate marker to delete')
    // before asking, it checks whether a marker exists: none means not one DELETE goes out
    expect(s3.requests.some((r) => r.method === 'DELETE')).toBe(false)
    expect(s3.object('demo', 'logs/run.txt')).toBeDefined()
  })
})

describe('Paging: a batch always asks for 500 keys; the UI shows the rows the endpoint returns', () => {
  it('OS-059 Listing requests always ask for 500 keys; the footer reads the row count verbatim', async () => {
    const { m, s3 } = await open({ seed: { demo: manyObjects(600), archive: {} } })
    await enter(m, 'demo')
    const lists = s3.requests.filter((r) => r.method === 'GET' && r.query.includes('list-type=2'))
    expect(lists.length).toBe(1)
    expect(lists[0]?.query).toContain('max-keys=500')
    expect(objectRows(m)).toBe(500)
    expect(pageText(m)).toBe('500 on this page')
    expect(disabledOf(m, 'next')).toBe(false)
    expect(disabledOf(m, 'prev')).toBe(true)
  })

  it('OS-060 Directory rows burn the keys; far fewer rows than 500 is still one batch', async () => {
    const { m, s3 } = await open({ seed: { demo: dirLayer(30, 30), archive: {} } })
    await enter(m, 'demo')
    // the fake endpoint counts keys like the real one: 30 keys per directory, so a 500-key batch fits only 17 directory rows — the app does not stitch, it draws exactly that
    const lists = s3.requests.filter((r) => r.method === 'GET' && r.query.includes('list-type=2'))
    expect(lists.length).toBe(1)
    expect(prefixRows(m)).toBe(17)
    expect(pageText(m)).toBe('17 on this page')
    expect(m.field('idx:d001/')?.textContent).toBe('1')

    await tap(m, '[data-test="next"]')
    expect(prefixRows(m)).toBe(13)
    expect(m.field('idx:d018/')?.textContent).toBe('1')
    expect(disabledOf(m, 'next')).toBe(true)
  })

  it('OS-061 A batch that holds everything has no next page', async () => {
    const { m } = await open({ seed: { demo: manyObjects(60), archive: {} } })
    await enter(m, 'demo')
    expect(objectRows(m)).toBe(60)
    expect(pageText(m)).toBe('60 on this page')
    expect(disabledOf(m, 'next')).toBe(true)
    expect(disabledOf(m, 'prev')).toBe(true)
  })

  it('OS-054 Previous page returns to the batch just read', async () => {
    const { m } = await open({ seed: { demo: manyObjects(600), archive: {} } })
    await enter(m, 'demo')
    await tap(m, '[data-test="next"]')
    expect(objectRows(m)).toBe(100)
    expect(m.has('k501.txt')).toBe(true)
    await tap(m, '[data-test="prev"]')

    expect(pageText(m)).toBe('500 on this page')
    expect(objectRows(m)).toBe(500)
    expect(m.has('k001.txt')).toBe(true)
    expect(m.has('k500.txt')).toBe(true)
    expect(m.has('k501.txt')).toBe(false)
  })

  it('OS-055 Deleting one object stays on the current batch', async () => {
    const { m, s3 } = await open({ seed: { demo: manyObjects(600), archive: {} }, confirm: true })
    await enter(m, 'demo')
    await tap(m, '[data-test="next"]')
    await tap(m, '[data-test="del:k501.txt"]')

    expect(m.text()).toContain('Deleted k501.txt')
    expect(s3.object('demo', 'k501.txt')).toBeUndefined()
    expect(pageText(m)).toBe('99 on this page')
    expect(m.has('k502.txt')).toBe(true)
    expect(disabledOf(m, 'prev')).toBe(false)
  })

  it('OS-057 Row numbers count per batch, restarting from 1 on every switch', async () => {
    const { m } = await open({ seed: { demo: manyObjects(600), archive: {} } })
    await enter(m, 'demo')
    expect(m.field('idx:k001.txt')?.textContent).toBe('1')
    expect(m.field('idx:k500.txt')?.textContent).toBe('500')

    await tap(m, '[data-test="next"]')
    expect(m.field('idx:k501.txt')?.textContent).toBe('1')
    expect(m.field('idx:k600.txt')?.textContent).toBe('100')
  })
})

describe('Upload and download: the same byte count on both ends', () => {
  it('OS-012 Uploads land in the current level', async () => {
    const { m, s3 } = await open({
      seed: { demo: { 'logs/keep.txt': { body: '已有\n', type: 'text/plain' } }, archive: {} },
      picks: [['/fake/in/a.txt', '/fake/in/b.txt']],
      files: { '/fake/in/a.txt': '甲的内容\n', '/fake/in/b.txt': '乙的内容\n' }
    })
    await enter(m, 'demo')
    await tap(m, '[data-test="dir:logs/"]')
    await tapText(m, 'Upload')
    await until(m, () => m.text().includes('Uploaded 2 objects'))
    // compare decoded text rather than byte arrays: the fake endpoint's copy is a node-side Uint8Array,
    // the test side is a jsdom-side one — different prototypes make toEqual cry "identical yet unequal"
    expect(textOf(s3, 'demo', 'logs/a.txt')).toBe('甲的内容\n')
    expect(textOf(s3, 'demo', 'logs/b.txt')).toBe('乙的内容\n')
    expect(m.text()).toContain('Uploaded 2 objects')
  })

  it('OS-013 A big file finishes in parts, and the endpoint\'s copy matches the local length', async () => {
    const size = 40 * MB
    const body = new Uint8Array(size)
    body[0] = 7
    body[size - 1] = 9
    const { m, s3 } = await open({
      picks: [['/fake/in/big.bin']],
      files: { '/fake/in/big.bin': body }
    })
    await enter(m, 'demo')
    await tapText(m, 'Upload')
    // a multipart upload is far slower than one listing: wait for the receipt in the top bar
    await until(m, () => m.text().includes('Uploaded 1 objects'))

    const stored = s3.object('demo', 'big.bin')
    expect(stored?.bytes.byteLength).toBe(size)
    expect(stored?.bytes[0]).toBe(7)
    expect(stored?.bytes[size - 1]).toBe(9)
    // 40 MB at 8 MB a part: five parts, not one fewer
    expect(s3.requests.filter((r) => r.method === 'PUT' && r.query.includes('partNumber=')).length).toBe(5)
    expect(m.text()).toContain('Uploaded 1 objects')
  })

  it('OS-014 Downloads land where chosen, byte-for-byte identical', async () => {
    const text = '对象存储的中文文本。\n第二行也在这一段里。\n'
    const { m, fake } = await open({
      seed: { demo: { '说明.txt': { body: text, type: 'text/plain; charset=utf-8' } }, archive: {} },
      picks: ['/fake/out/说明.txt']
    })
    await enter(m, 'demo')
    await tap(m, '[data-test="dl:说明.txt"]')

    expect(fake.text('/fake/out/说明.txt')).toBe(text)
    expect(m.text()).toContain('Downloaded 说明.txt')
  })

  it('OS-063 A download cut in half leaves no partial file at the destination', async () => {
    const { m, fake, s3 } = await open({
      seed: { demo: { '半份.txt': { body: '断之前到过一段', type: 'text/plain' } }, archive: {} },
      picks: ['/fake/out/半份.txt']
    })
    // report 128 KB, send 1 KB, tear down: the other side gets nothing but a dead line
    s3.streamGet = { bucket: 'demo', key: '半份.txt', totalBytes: 128 * 1024, cutAfterBytes: 1024 }
    await enter(m, 'demo')
    await tap(m, '[data-test="dl:半份.txt"]')
    await until(m, () => m.text().includes('Cannot reach the endpoint ('), 3000)

    expect(fake.vol.has('/fake/out/半份.txt')).toBe(false)
    expect(m.text()).not.toContain('Downloaded')
  })

  it('OS-064 An object the endpoint reports at 300 MB downloads as normal — no refusal sentence', async () => {
    const huge = 300 * MB
    const { m, s3, written } = await open({
      seed: { demo: { 'huge.bin': { body: '', type: 'application/octet-stream', sizeHint: huge } }, archive: {} },
      picks: ['/fake/out/huge.bin']
    })
    // the fake endpoint replays one 64 KB chunk up to the reported size: no real 300 MB allocated, yet the bytes on the wire are real
    s3.streamGet = { bucket: 'demo', key: 'huge.bin', totalBytes: huge }
    await enter(m, 'demo')
    await tap(m, '[data-test="dl:huge.bin"]')
    await until(m, () => m.text().includes('Downloaded huge.bin'))

    expect(m.text()).not.toContain('limit')
    expect(m.text()).not.toContain('refus')
    expect(written.get('/fake/out/huge.bin')).toBe(huge)
  })

  it('OS-065 The backend dying mid-flight fails the running transfer on the spot', async () => {
    const size = 40 * MB
    const body = new Uint8Array(size)
    const { m, fake } = await open({
      picks: [['/fake/in/big.bin']],
      files: { '/fake/in/big.bin': body },
      // wait before every part's bytes: the transfer really is "still under way", so the exit moment judges cleanly
      ioDelay: 40
    })
    await enter(m, 'demo')
    const up = m.field('upload') as HTMLButtonElement | null
    expect(up, 'upload button not found').not.toBeNull()
    await act(async () => {
      up!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
    for (let i = 0; i < 100 && !m.text().includes('Uploading'); i += 1) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 5))
      })
    }
    expect(m.text()).toContain('Uploading')
    await act(async () => {
      fake.emit({ kind: 'backend:exited' })
    })
    await until(m, () => m.text().includes('The backend process exited mid-flight; transfers under way did not finish'))

    expect(m.text()).not.toContain('Uploading')
    // the 40 MB multipart through the whole fake endpoint measures around 5 s in practice; the default 5 s line is too tight — this one gets its own timeout
  }, 20_000)

  it('OS-041 A file hovering in the window, unreleased, reads its landing spot', async () => {
    const { m, s3 } = await open({
      seed: { demo: { 'logs/keep.txt': { body: '已有\n', type: 'text/plain' } }, archive: {} }
    })
    await enter(m, 'demo')
    await dragFilesOver(m)
    expect(m.text()).toContain('Drop to upload to demo (root)')

    await tap(m, '[data-test="dir:logs/"]')
    await dragFilesOver(m)
    expect(m.text()).toContain('Drop to upload to demo/logs/')
    // before the release, not one byte moves
    expect(s3.requests.filter((r) => r.method === 'PUT').length).toBe(0)
  })

  it('OS-042 Releasing a drop uploads into the current level', async () => {
    const { m, s3 } = await open({
      seed: { demo: { 'logs/keep.txt': { body: '已有\n', type: 'text/plain' } }, archive: {} },
      files: { '/fake/drop/甲.txt': '甲的内容\n', '/fake/drop/乙.txt': '乙的内容\n' },
      dropPaths: { '甲.txt': '/fake/drop/甲.txt', '乙.txt': '/fake/drop/乙.txt' }
    })
    await enter(m, 'demo')
    await tap(m, '[data-test="dir:logs/"]')
    await m.dropFiles('.s3', [droppedFile('甲.txt'), droppedFile('乙.txt')])
    await until(m, () => m.text().includes('Uploaded 2 objects'))

    expect(textOf(s3, 'demo', 'logs/甲.txt')).toBe('甲的内容\n')
    expect(textOf(s3, 'demo', 'logs/乙.txt')).toBe('乙的内容\n')
    expect(m.has('甲.txt')).toBe(true)
    expect(m.has('乙.txt')).toBe(true)
    // once released, the landing-spot line retires
    expect(m.text()).not.toContain('Drop to upload')
  })

  it('OS-043 Releasing without a bucket selected names the missing step', async () => {
    const { m, s3 } = await open()
    await m.dropFiles('.s3', [droppedFile('甲.txt', '甲的内容\n')])
    await quiet(m)

    expect(m.text()).toContain('Pick a bucket on the left first — dropped files need a place to land')
    expect(s3.requests.filter((r) => r.method === 'PUT').length).toBe(0)
  })

  it('OS-044 With the connection card open, dropped items do nothing', async () => {
    const { m, s3 } = await openFresh()
    await m.dropFiles('.s3', [droppedFile('甲.txt', '甲的内容\n')])
    await quiet(m)

    expect(cardIsOpen(m)).toBe(true)
    expect(s3.requests.length).toBe(0)
  })

  it('OS-045 An unreadable dropped item reads this one sentence', async () => {
    const { m, s3 } = await open()
    await enter(m, 'demo')
    // a folder in a drop is also a "file": no local path comes out (it is not in the double's lookup table), and the backend cannot read it on its own disk either
    await m.dropFiles('.s3', [droppedFile('logs')])
    await until(m, () => m.text().includes('The dropped item could not be read; nothing was uploaded'))

    expect(s3.requests.filter((r) => r.method === 'PUT').length).toBe(0)
    expect(s3.object('demo', 'logs')).toBeUndefined()
  })
})

describe('The preview is reserved for recognized types', () => {
  const seed: Record<string, Record<string, SeedObject>> = {
    demo: {
      '说明.txt': { body: '对象存储的中文文本。\n第二行也在这一段里。\n', type: 'text/plain; charset=utf-8' },
      'pic.png': { body: new Uint8Array([137, 80, 78, 71]), type: 'image/png' },
      'a.zip': { body: new Uint8Array(64), type: 'application/zip' },
      'long.txt': { body: new Uint8Array(9 * MB), type: 'text/plain; charset=utf-8' }
    },
    archive: {}
  }

  async function openAndSelect(key: string): Promise<Mount> {
    const opened = await open({ seed })
    await enter(opened.m, 'demo')
    await tap(opened.m, `[data-test="row:${key}"]`)
    return opened.m
  }

  it('OS-016 Text objects read out verbatim, Chinese intact', async () => {
    const m = await openAndSelect('说明.txt')
    expect(m.text()).toContain('对象存储的中文文本。')
    expect(m.text()).toContain('第二行也在这一段里。')
  })

  it('OS-017 Image objects come from a locally generated image URL', async () => {
    Object.defineProperty(globalThis.URL, 'createObjectURL', {
      value: () => 'blob:airship://s3/from-stub',
      configurable: true,
      writable: true
    })
    Object.defineProperty(globalThis.URL, 'revokeObjectURL', { value: () => undefined, configurable: true, writable: true })

    const m = await openAndSelect('pic.png')
    const src = m.container.querySelector('img')?.getAttribute('src')
    expect(src).toBe('blob:airship://s3/from-stub')
    expect(src).not.toContain('127.0.0.1')
  })

  it('OS-018 An unrecognized type gets no preview, and the type is named', async () => {
    const m = await openAndSelect('a.zip')
    expect(m.text()).toContain('No preview for this type (application/zip)')
  })

  it('OS-019 The preview has a ceiling; past it both numbers are read out', async () => {
    const opened = await open({ seed })
    await enter(opened.m, 'demo')
    const before = opened.s3.requests.length
    await tap(opened.m, '[data-test="row:long.txt"]')
    await until(opened.m, () => opened.m.text().includes('over the 8 MB preview limit'))

    expect(opened.m.text()).toContain('It is 9 MB, over the 8 MB preview limit')
    // saying "too big, no preview" must not first haul those nine megabytes whole back over: the endpoint was asked nothing
    const got = opened.s3.requests.slice(before).filter((r) => r.method === 'GET')
    expect(got.length).toBe(0)
  })
})

describe('Destructive actions ask first; bucket creation and links each read like a person', () => {
  const seed: Record<string, Record<string, SeedObject>> = {
    demo: { '说明.txt': { body: '要删的那一份\n', type: 'text/plain; charset=utf-8' } },
    archive: {}
  }

  it('OS-020 Asked once; answering "no" moves nothing', async () => {
    const { m, s3 } = await open({ seed, confirm: false })
    await enter(m, 'demo')
    await tap(m, '[data-test="del:说明.txt"]')

    expect(s3.object('demo', '说明.txt')).toBeDefined()
    expect(m.has('说明.txt')).toBe(true)
    expect(m.text()).not.toContain('Deleted')
  })

  it('OS-021 Answering "yes" removes it from the endpoint', async () => {
    const { m, s3 } = await open({ seed, confirm: true })
    await enter(m, 'demo')
    await tap(m, '[data-test="del:说明.txt"]')

    expect(s3.object('demo', '说明.txt')).toBeUndefined()
    // the receipt line in the top bar carries this same name, so "the row left" must be judged on the row itself
    expect(m.container.querySelectorAll('[data-test="row:说明.txt"]').length).toBe(0)
    expect(m.text()).toContain('Deleted 说明.txt')
  })

  it('OS-022 A bad bucket name reads out the exact rule it broke', async () => {
    const { m, s3 } = await open({ seed })
    await tapText(m, 'New bucket')
    await fill(m, 's3-newbucket', 'My_Bucket')
    await tapText(m, 'Create')

    expect(m.text()).toContain('Bucket names may only use lowercase letters, digits, and hyphens')
    expect(s3.buckets.has('My_Bucket')).toBe(false)
  })

  it('OS-023 A valid name is created and enters the left rail', async () => {
    const { m, s3 } = await open({ seed })
    await tapText(m, 'New bucket')
    await fill(m, 's3-newbucket', 'new-demo')
    await tapText(m, 'Create')

    expect(s3.buckets.has('new-demo')).toBe(true)
    expect(m.has('new-demo')).toBe(true)
    expect(m.text()).toContain('Bucket new-demo created')
  })

  it('OS-024 A temporary link is copied to the clipboard, its validity read out', async () => {
    const { m, fake, host } = await open({ seed })
    await enter(m, 'demo')
    await tap(m, '[data-test="link:说明.txt"]')

    const link = m.clipboard.text
    expect(link).toContain('X-Amz-Signature')
    expect(link).toContain('X-Amz-Expires=3600')
    expect(link).toContain(`${host}/demo/`)
    expect(m.text()).toContain('Temporary link copied, valid for one hour')
  })

  it('OS-025 Editing the current source to another endpoint hides the old one\'s buckets', async () => {
    const first = await open({ seed: { 'only-one': {}, archive: {} } })
    expect(first.m.has('only-one')).toBe(true)

    // switch houses: another fake endpoint; the top bar's 「Connection settings」 edits exactly the current source
    const second = new FakeS3({ 'only-two': {} })
    const other = await second.start()
    stoppers.push(() => second.stop())

    await tapText(first.m, 'Connection settings')
    await fill(first.m, 's3-endpoint', other)
    await tapText(first.m, 'Save')

    expect(first.m.has('only-two')).toBe(true)
    expect(first.m.has('only-one')).toBe(false)
  })
})

describe('Rename: only object rows carry this button', () => {
  const seed: Record<string, Record<string, SeedObject>> = {
    demo: {
      '说明.txt': { body: '要改名的那一份\n', type: 'text/plain; charset=utf-8' },
      'pic.png': { body: new Uint8Array([137, 80, 78, 71]), type: 'image/png' },
      'logs/run.txt': { body: '一份日志\n', type: 'text/plain' },
      'huge.bin': { body: '', type: 'application/octet-stream', sizeHint: 6 * 1024 * MB }
    },
    archive: {}
  }

  /** write requests the fake endpoint saw (a copy is a PUT with the copy-source header, a delete is DELETE) */
  function writeRequests(s3: FakeS3): number {
    return s3.requests.filter((r) => r.method === 'PUT' || r.method === 'DELETE' || r.method === 'POST').length
  }

  it('OS-046 Renaming an object swaps the key on the endpoint; the bytes are untouched', async () => {
    const { m, s3 } = await open({ seed })
    await enter(m, 'demo')
    await tap(m, '[data-test="ren:说明.txt"]')

    // a centered modal: it reads out which key is being changed, and the field is prefilled with the current name
    expect(m.text()).toContain('Rename demo/说明.txt to:')
    expect((m.find('#s3-rename') as HTMLInputElement).value).toBe('说明.txt')
    await fill(m, 's3-rename', '备注.txt')
    await tapText(m, 'Apply')

    expect(textOf(s3, 'demo', '备注.txt')).toBe('要改名的那一份\n')
    expect(s3.object('demo', '说明.txt')).toBeUndefined()
    expect(m.has('备注.txt')).toBe(true)
    expect(m.container.querySelectorAll('[data-test="row:说明.txt"]').length).toBe(0)
    expect(m.text()).toContain('Renamed 说明.txt → 备注.txt')
  })

  it('OS-047 An empty, slashed, or unchanged new name is refused in place', async () => {
    const { m, s3 } = await open({ seed })
    await enter(m, 'demo')
    await tap(m, '[data-test="ren:说明.txt"]')
    const before = writeRequests(s3)

    await fill(m, 's3-rename', 'a/b')
    await tapText(m, 'Apply')
    expect(m.text()).toContain('Do not put a slash in the new name; rename only within this level')

    await fill(m, 's3-rename', '')
    await tapText(m, 'Apply')
    expect(m.text()).toContain('The new name is empty')

    await fill(m, 's3-rename', '说明.txt')
    await tapText(m, 'Apply')
    expect(m.text()).toContain('The name did not change; nothing would move')
    expect(writeRequests(s3)).toBe(before)
  })

  it('OS-048 An object of that name already in this level must not be overwritten', async () => {
    const { m, s3 } = await open({ seed })
    await enter(m, 'demo')
    await tap(m, '[data-test="ren:说明.txt"]')
    const png = s3.object('demo', 'pic.png')
    const before = writeRequests(s3)

    await fill(m, 's3-rename', 'pic.png')
    await tapText(m, 'Apply')

    expect(m.text()).toContain('This level already has an object named pic.png')
    expect(s3.object('demo', '说明.txt')).toBeDefined()
    expect(s3.object('demo', 'pic.png')).toBe(png)
    expect(writeRequests(s3)).toBe(before)
  })

  it('OS-049 Past the server-side copy limit: refused before anything starts, both numbers read out', async () => {
    const { m, s3 } = await open({ seed })
    await enter(m, 'demo')
    await tap(m, '[data-test="ren:huge.bin"]')

    expect(m.text()).toContain('This object is 6.0 GB, over the 5 GB server-side single-copy limit; it cannot be renamed')
    // refused before the modal opens: no modal at all, and no write request reached the endpoint
    expect(m.find('#s3-rename')).toBeNull()
    expect(writeRequests(s3)).toBe(0)
  })

  it('OS-050 Directory rows and bucket rows have no rename button', async () => {
    const { m } = await open({ seed })
    await enter(m, 'demo')
    expect(m.has('logs/')).toBe(true)

    const dirRow = m.field('dir:logs/')?.closest('tr')
    expect(dirRow?.querySelectorAll('[data-test^="ren:"]').length).toBe(0)
    // the bucket rows in the left rail do not read out this word
    expect(m.container.querySelector('nav')?.textContent).not.toContain('Rename')
    // every rename button hangs on an object row (this level has three object rows; logs/ is a directory row)
    const renKeys = [...m.container.querySelectorAll('[data-test^="ren:"]')].map((e) => e.getAttribute('data-test')!.slice(4))
    expect(renKeys.length).toBe(3)
    for (const key of renKeys) {
      expect(m.container.querySelector(`[data-test="row:${key}"]`), `ren:${key} is not on an object row`).not.toBeNull()
    }
  })

  it('OS-051 Cancel, Esc, or a backdrop click on the rename modal folds it away; the endpoint stays untouched', async () => {
    const { m, s3 } = await open({ seed })
    await enter(m, 'demo')

    await tap(m, '[data-test="ren:说明.txt"]')
    await fill(m, 's3-rename', '改成谁都不算')
    await tapText(m, 'Cancel')
    expect(m.find('#s3-rename')).toBeNull()

    await tap(m, '[data-test="ren:pic.png"]')
    await m.key('Escape')
    expect(m.find('#s3-rename')).toBeNull()

    await tap(m, '[data-test="ren:说明.txt"]')
    await tap(m, '[data-test="rename-backdrop"]')
    expect(m.find('#s3-rename')).toBeNull()

    expect(s3.object('demo', '说明.txt')).toBeDefined()
    expect(s3.object('demo', 'pic.png')).toBeDefined()
    expect(s3.object('demo', 'logs/run.txt')).toBeDefined()
    expect(writeRequests(s3)).toBe(0)
  })
})

describe('Several sources on one machine', () => {
  /** open one source first, then add a second through the 「Add source」 row in the source menu (two fake endpoints, each on its own port) */
  async function openTwo(options: { confirm?: boolean } = {}): Promise<Opened & { second: FakeS3; endpoint2: string; host2: string }> {
    const opened = await open({ seed: { 'only-one': {} }, confirm: options.confirm })
    const second = new FakeS3({ 'only-two': {} })
    const endpoint2 = await second.start()
    stoppers.push(() => second.stop())

    await tap(opened.m, '[data-test="sources-toggle"]')
    await tap(opened.m, '[data-test="sources-add"]')
    await fill(opened.m, 's3-name', '另一家')
    await fill(opened.m, 's3-endpoint', endpoint2)
    await fill(opened.m, 's3-ak', 'rustfsadmin')
    await fill(opened.m, 's3-sk', 'rustfsadmin')
    await tapText(opened.m, 'Connect')

    return { ...opened, second, endpoint2, host2: new URL(endpoint2).host }
  }

  /** the names in the source menu's column, in order of appearance.
   * The column is the shared DropdownMenu: while open its rows live on the document (portal),
   * which is exactly where the harness reads on-screen content */
  function rowNames(m: Mount): string[] {
    return m.findAll('[data-test^="pick:"]').map((e) => e.getAttribute('data-test')!.slice(5))
  }

  it('OS-026 After adding a source the column reads two names, with 「Add source」 last', async () => {
    const { m } = await openTwo()
    await tap(m, '[data-test="sources-toggle"]')

    expect(rowNames(m)).toEqual(['本机', '另一家'])
    // 「Add source」 follows both sources as the column's last row
    const rows = m.findAll('.s3__menu-row')
    expect(rows[rows.length - 1]?.getAttribute('data-test')).toBe('sources-add')
  })

  it('OS-027 Clicking another source replaces the bucket list wholesale', async () => {
    const { m } = await openTwo()
    expect(m.has('only-two')).toBe(true)

    await tap(m, '[data-test="sources-toggle"]')
    await tap(m, '[data-test="pick:本机"]')

    expect(m.has('only-one')).toBe(true)
    expect(m.has('only-two')).toBe(false)
  })

  it('OS-028 Only the current row in the column carries the "current" highlight', async () => {
    const { m } = await openTwo()
    await tap(m, '[data-test="sources-toggle"]')
    expect(m.field('pick:另一家')?.className).toContain('s3__menu-row--on')
    expect(m.field('pick:本机')?.className).not.toContain('s3__menu-row--on')

    await tap(m, '[data-test="pick:本机"]')
    await tap(m, '[data-test="sources-toggle"]')
    expect(m.field('pick:本机')?.className).toContain('s3__menu-row--on')
    expect(m.field('pick:另一家')?.className).not.toContain('s3__menu-row--on')
  })

  it('OS-029 Reopening returns to the source last used', async () => {
    const { m, fake } = await openTwo()
    await tap(m, '[data-test="sources-toggle"]')
    await tap(m, '[data-test="pick:本机"]')
    await act(async () => m.unmount())

    // reopen with the same settings: the source button reads the one last clicked, and both sources are still there
    const again = await mountUi(<S3App api={fake.api} />, { fake })
    mounts.push(again)
    await quiet(again)
    expect(again.field('sources-toggle')?.textContent).toContain('本机')
    expect(again.has('only-one')).toBe(true)
    await tap(again, '[data-test="sources-toggle"]')
    expect(rowNames(again)).toEqual(['本机', '另一家'])
  })

  it('OS-030 A duplicate name is said on the spot, and the column grows no extra row', async () => {
    const { m } = await openTwo()
    await tap(m, '[data-test="sources-toggle"]')
    await tap(m, '[data-test="sources-add"]')
    await fill(m, 's3-name', '本机')
    await fill(m, 's3-ak', 'rustfsadmin')
    await fill(m, 's3-sk', 'rustfsadmin')
    await tapText(m, 'Connect')

    expect(m.text()).toContain('There is already a source named "本机", pick another name')
    await tap(m, '[data-test="sources-toggle"]')
    expect(rowNames(m)).toEqual(['本机', '另一家'])
  })

  it('OS-031 Deleting the current source from the card promotes the remaining one and lists its buckets', async () => {
    const { m, fake } = await openTwo({ confirm: true })
    await tapText(m, 'Connection settings')
    await tap(m, '[data-test="source-remove"]')

    expect(m.field('sources-toggle')?.textContent).toContain('本机')
    expect(m.has('only-one')).toBe(true)
    expect(m.has('only-two')).toBe(false)
    expect(fake.settingsStore[SOURCES_KEY]).toHaveLength(1)
    expect(fake.settingsStore[CURRENT_KEY]).toBe('本机')
  })

  it('OS-032 Deleting the last source returns to the never-connected shape, card left open', async () => {
    const { m, fake } = await open({ seed: { 'only-one': {} }, confirm: true })
    await tapText(m, 'Connection settings')
    await tap(m, '[data-test="source-remove"]')

    expect(m.field('sources-toggle')?.textContent).toContain('No endpoint connected yet')
    expect(hasLabel(m, 'Connect')).toBe(true)
    expect(fake.settingsStore[SOURCES_KEY]).toEqual([])

    await tap(m, '[data-test="sources-toggle"]')
    expect(rowNames(m)).toEqual([])
    expect(m.has('Add source')).toBe(true)
  })

  it('OS-062 The card title says whether this is an add or an edit', async () => {
    const { m } = await openTwo()
    await tap(m, '[data-test="sources-toggle"]')
    await tap(m, '[data-test="sources-add"]')
    expect(m.has('Add source')).toBe(true)
    expect(m.has('Edit source')).toBe(false)

    await tapText(m, 'Cancel')
    await tapText(m, 'Connection settings')
    expect(m.has('Edit source')).toBe(true)
    expect(m.has('Add source')).toBe(false)
  })
})

describe('The console speaks Chinese (the SDK language machinery, book lang.md)', () => {
  it('OS-066 switching to 简体中文 turns the console\'s own wording Chinese', async () => {
    const { m } = await open()
    await tapText(m, 'Settings')
    await m.select('Language', 'zh')
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(hasLabel(m, '连接设置')).toBe(true)
    expect(hasLabel(m, '刷新')).toBe(true)
    expect(hasLabel(m, '新建存储桶')).toBe(true)
    expect(m.has('存储桶')).toBe(true)
    expect(hasLabel(m, 'Refresh')).toBe(false)

    await tap(m, '[data-test="sources-toggle"]')
    expect(m.has('添加来源')).toBe(true)
  })

  it('OS-067 a sentence already on screen re-paints in Chinese after the switch', async () => {
    const { m, s3 } = await open()
    // an error strip held as a dictionary slot, not as finished text: the switch repaints it with no new action
    await m.dropFiles('.s3', [droppedFile('甲.txt', '甲的内容\n')])
    await quiet(m)
    expect(m.text()).toContain('Pick a bucket on the left first — dropped files need a place to land')

    await tapText(m, 'Settings')
    await m.select('Language', 'zh')
    expect(m.text()).toContain('请先在左侧选择一个存储桶——拖入的文件需要落点')
    expect(s3.requests.filter((r) => r.method === 'PUT').length).toBe(0)
  })

  it('OS-068 switching leaves names and data coming from the endpoint untouched', async () => {
    const { m, s3 } = await open({
      seed: { demo: { '说明.txt': { body: '对象存储的中文文本。\n第二行也在这一段里。\n', type: 'text/plain; charset=utf-8' } }, archive: {} }
    })
    await enter(m, 'demo')
    await tap(m, '[data-test="row:说明.txt"]')
    await until(m, () => m.text().includes('对象存储的中文文本。'))

    // a backend sentence lands in the error strip too — its wording belongs to the backend, not to the dictionary
    s3.denyAll = true
    await tapText(m, 'Refresh')
    await until(m, () => m.text().includes('The endpoint rejected this key (403)'))
    s3.denyAll = false

    await tapText(m, 'Settings')
    await m.select('Language', 'zh')
    // names and data stay verbatim; only the console's own wording moved to Chinese
    expect(m.has('demo')).toBe(true)
    expect(m.has('说明.txt')).toBe(true)
    expect(m.text()).toContain('对象存储的中文文本。')
    expect(m.text()).toContain('第二行也在这一段里。')
    expect(m.text()).toContain('The endpoint rejected this key (403)')
    expect(hasLabel(m, '关闭')).toBe(true)
  })

  it('OS-069 the language choice is remembered by this app alone', async () => {
    const { m, fake, source } = await open()
    await tapText(m, 'Settings')
    await m.select('Language', 'zh')
    expect(fake.settingsStore['lang']).toBe('zh')
    await act(async () => m.unmount())

    // reopen with the same settings: the first painted left rail title is the Chinese one
    const { fake: again } = newFake()
    again.settingsStore[SOURCES_KEY] = [source]
    again.settingsStore[CURRENT_KEY] = source.name
    again.settingsStore['lang'] = 'zh'
    const m2 = await mountUi(<S3App api={again.api} />, { fake: again })
    mounts.push(m2)
    await until(m2, () => m2.text().includes('存储桶'))
    expect(document.documentElement.lang).toBe('zh-CN')
  })
})

describe('Settings view: language, theme, version', () => {
  it('OS-070 「Settings」 opens a view with the language, theme and version lines', async () => {
    const { m } = await open()
    await tapText(m, 'Settings')
    expect(m.has('Language')).toBe(true)
    expect(m.has('Theme')).toBe(true)
    expect(m.text()).toContain('Version ')
    // the switcher moved behind this entry: exactly one language select lives on screen
    expect(m.findAll('[aria-label="Language"]').length).toBe(1)

    // the theme picker speaks the SDK's shared vocabulary, here in its English tier (Chinese tier: LA-009);
    // the shared picker only mounts its list while open, so the harness reads it the way a user does
    expect(await m.options('Theme')).toEqual(['Follow system', 'Dark', 'Light'])

    await m.select('Language', 'zh')
    expect(m.has('语言')).toBe(true)
    expect(m.has('主题')).toBe(true)
    expect(m.text()).toContain('版本 ')

    await tapText(m, '返回')
    expect(m.find('[data-test="settings-backdrop"]')).toBeNull()
  })

  it('OS-071 the version line reads this app\'s own package.json version', async () => {
    const { m } = await open()
    await tapText(m, 'Settings')
    expect(m.text()).toContain(`Version ${appVersion}`)
    await m.select('Language', 'zh')
    expect(m.text()).toContain(`版本 ${appVersion}`)
  })

  it('OS-072 choosing Dark keeps the interface dark and survives relaunch', async () => {
    const { m, fake } = await open()
    await tapText(m, 'Settings')
    await m.select('Theme', 'light')
    expect(document.documentElement.dataset.theme).toBe('light')
    await m.select('Theme', 'dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    await act(async () => m.unmount())

    // reopen with the same settings store: the mode was remembered, and the line reads it back
    const again = await mountUi(<S3App api={fake.api} />, { fake })
    mounts.push(again)
    await quiet(again)
    expect(document.documentElement.dataset.theme).toBe('dark')
    await tapText(again, 'Settings')
    expect(again.selected('Theme').value).toBe('dark')
  })
})
