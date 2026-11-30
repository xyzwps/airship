import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  addBook,
  coverUrl,
  loadBooks,
  removeBook,
  saveBooks,
  setProgress,
  type BookRecord
} from '../index'
import { LIB, libraryShelf } from '../../tests/helpers/fakeLibrary'
import { TestAirship } from '@airship/sdk/testing'

/**
 * The LB booklet (src/apps/airship-reader/library/specs/library.md).
 *
 * The library's work lives in **the real backend's `handle`** (`backendStore.ts`); the tests wire it
 * onto TestAirship's in-memory volume — what gets exercised is the on-disk logic itself, not a
 * re-typed copy. The renderer-side layer here is just forwarding, so the assertions still read the
 * raw text of that memory volume and the index file.
 */

const INDEX = `${LIB}/library.json`

/**
 * The image sources `img-src` explicitly allows in the app window's CSP.
 * Whether a cover can render is decided by it, so this judgment checks against the real policy,
 * not against memory.
 *
 * The single source of truth for the policy is `src/sdk/csp.ts`: cspPlugin injects it at build time
 * into every package's entry html, so "read the production line's policy" means reading this file
 * (`AIRSHIP_CSP_DEV` is the dev-only policy, listed after it, so the first hit `exec` returns is
 * exactly the tightened production one).
 */
function appImgSchemes(): string[] {
  const html = readFileSync(join(__dirname, '..', '..', '..', '..', 'sdk', 'csp.ts'), 'utf8').replace(/\s+/g, ' ')
  const m = /img-src\s+([^;]+);/.exec(html)
  if (!m) throw new Error('img-src not found in src/sdk/csp.ts; this judgment has no basis anymore')
  return m[1]!
    .split(/\s+/)
    .filter((s) => s !== "'self'")
    .map((s) => s.replace(/:$/, ''))
}

function shelf(): TestAirship {
  return libraryShelf()
}

/** The index is read as its raw on-disk text in the memory volume */
function indexed(fake: TestAirship): { version: number; books: BookRecord[] } {
  return JSON.parse(fake.text(INDEX)) as { version: number; books: BookRecord[] }
}

describe('The index file carries its own version', () => {
  it('LB-001 while the library is still empty the read yields an empty list', async () => {
    const fake = shelf()
    expect(await loadBooks(fake.api)).toEqual([])
  })

  it('LB-002 a v2 index is read back as-is, and lands on disk with version: 2', async () => {
    const fake = shelf()
    const src = '/fake/media/起风了.epub'
    fake.seed(src, 'EPUB'.repeat(8))
    const book = await addBook(fake.api, { sourcePath: src, format: 'epub', title: '起风了', author: '堀辰雄' })

    const [again] = await loadBooks(fake.api)
    expect(again).toBeTruthy()
    expect(again!.id).toBe(book.id)
    expect(again!.title).toBe('起风了')
    expect(again!.author).toBe('堀辰雄')
    expect(again!.format).toBe('epub')
    expect(again!.file).toBe(book.file)
    expect(again!.cover).toBeNull()
    expect(again!.size).toBe(32)
    expect(again!.progress).toBeNull()
    expect(again!.meta).toEqual({})
    expect(indexed(fake).version).toBe(2)
  })

  it('LB-003 a version mismatch names the file to delete', async () => {
    const fake = shelf()
    fake.seed(INDEX, '{"version":1,"books":[]}')
    await expect(loadBooks(fake.api)).rejects.toThrow('Library index is v1, but this package only accepts v2.')
    const message = await loadBooks(fake.api).catch((e: unknown) => String(e))
    expect(message).toContain('Delete ~/.airship/data/airship-reader/library/library.json')
    expect(message).toContain('the book files and covers are untouched')

    // One with no version written is refused the same way; it reads out v?
    const blank = shelf()
    blank.seed(INDEX, '{"books":[]}')
    await expect(loadBooks(blank.api)).rejects.toThrow('Library index is v?, but this package only accepts v2.')
  })

  it('LB-004 when books is not a list, a separate error is raised', async () => {
    const fake = shelf()
    fake.seed(INDEX, '{"version":2,"books":{"a":1}}')
    await expect(loadBooks(fake.api)).rejects.toThrow('Library index has an invalid format')
  })
})

describe('Dedup happens before copying', () => {
  it('LB-005 size and title both matching counts as the same book, no second copy', async () => {
    const fake = shelf()
    const first = '/fake/media/书名.epub'
    fake.seed(first, 'A'.repeat(64))
    const before = await addBook(fake.api, { sourcePath: first, format: 'epub', title: '同一本', author: '' })
    const filesBefore = [...fake.vol.keys()].filter((p) => p.startsWith(`${LIB}/files/`)).length

    // Same file at another path: size and title both match → same book
    const again = '/fake/other/同名副本.epub'
    fake.seed(again, 'A'.repeat(64))
    const after = await addBook(fake.api, { sourcePath: again, format: 'epub', title: '同一本', author: '' })

    expect(after.id).toBe(before.id)
    expect(await loadBooks(fake.api)).toHaveLength(1)
    const filesAfter = [...fake.vol.keys()].filter((p) => p.startsWith(`${LIB}/files/`)).length
    expect(filesAfter).toBe(filesBefore)
  })

  it('LB-006 only the size matching is not the same book', async () => {
    const fake = shelf()
    const a = '/fake/media/a.epub'
    const b = '/fake/media/b.epub'
    fake.seed(a, 'B'.repeat(50))
    fake.seed(b, 'B'.repeat(50))
    const one = await addBook(fake.api, { sourcePath: a, format: 'epub', title: '甲', author: '' })
    const two = await addBook(fake.api, { sourcePath: b, format: 'epub', title: '乙', author: '' })

    expect(two.id).not.toBe(one.id)
    expect((await loadBooks(fake.api)).length).toBe(2)
    expect(fake.vol.has(`${LIB}/files/${two.id}.epub`)).toBe(true)
  })

  it('LB-007 a new book sorts first, its body lands at files/<book id>.<extension>', async () => {
    const fake = shelf()
    const src = '/fake/media/河上的船.MOBI'
    fake.seed(src, 'mobi-bytes')
    const book = await addBook(fake.api, { sourcePath: src, format: 'mobi', title: '河上的船', author: '' })

    expect(book.file).toBe(`files/${book.id}.mobi`)
    const dest = `${LIB}/${book.file}`
    expect(fake.text(dest)).toBe('mobi-bytes')

    // After the source file is deleted, the library's own copy is what gets read
    fake.vol.delete(src)
    const [listed] = await loadBooks(fake.api)
    expect(listed!.title).toBe('河上的船')
    expect(fake.text(`${LIB}/${listed!.file}`)).toBe('mobi-bytes')
  })
})

describe('Covers are handed in by the importer', () => {
  it('LB-008 give cover bytes and they are stored; give none and the import still succeeds', async () => {
    const fake = shelf()
    const withCover = '/fake/media/有封面.epub'
    const noCover = '/fake/media/没封面.epub'
    fake.seed(withCover, 'x'.repeat(20))
    fake.seed(noCover, 'y'.repeat(20))

    const a = await addBook(fake.api, {
      sourcePath: withCover,
      format: 'epub',
      title: '有封面',
      author: '',
      coverBytes: new TextEncoder().encode('PNGDATA'),
      coverExt: 'png'
    })
    const b = await addBook(fake.api, { sourcePath: noCover, format: 'epub', title: '没封面', author: '' })

    expect(a.cover).toBe(`covers/${a.id}.png`)
    expect(fake.text(`${LIB}/covers/${a.id}.png`)).toBe('PNGDATA')
    expect(b.cover).toBeNull()
    expect((await loadBooks(fake.api)).length).toBe(2)
  })

  it('LB-009 a cover address given to an image actually renders; without a cover you get an empty value', async () => {
    const fake = shelf()
    const src = '/fake/media/c.epub'
    fake.seed(src, 'z'.repeat(9))
    const withCover = await addBook(fake.api, {
      sourcePath: src,
      format: 'epub',
      title: 'c',
      author: '',
      coverBytes: new TextEncoder().encode('IMG')
    })
    const url = await coverUrl(fake.api, withCover)
    expect(url, 'a book with a cover should yield an address that can render').not.toBeNull()
    expect(url!.startsWith('data:image/jpeg;base64,')).toBe(true)
    expect(atob(url!.split(',')[1]!)).toBe('IMG')

    // The judgment is "the UI can render it", not "the address points at a file":
    // any scheme the app window's CSP img-src doesn't list gets blocked outright into a broken image.
    // 'self' doesn't count here — the page loads over file://, and Chromium does not treat file:
    // subresources as same-origin.
    const allowed = appImgSchemes()
    const scheme = url!.slice(0, url!.indexOf(':'))
    expect(allowed, `Cover URL uses ${scheme}: while the app window's img-src only allows ${allowed.join(' / ')}`)
      .toContain(scheme)

    const bare: BookRecord = { ...withCover, cover: null }
    expect(await coverUrl(fake.api, bare)).toBeNull()
  })
})

describe('Deletion clears the index and the files together', () => {
  it('LB-010 deleting a book removes body and cover together, other books untouched', async () => {
    const fake = shelf()
    const src = '/fake/media/del.epub'
    const keep = '/fake/media/keep.epub'
    fake.seed(src, 'd'.repeat(12))
    fake.seed(keep, 'k'.repeat(13))
    const doomed = await addBook(fake.api, {
      sourcePath: src,
      format: 'epub',
      title: '要删的',
      author: '',
      coverBytes: new TextEncoder().encode('C')
    })
    const kept = await addBook(fake.api, { sourcePath: keep, format: 'epub', title: '留下的', author: '' })

    await removeBook(fake.api, doomed.id)

    const left = await loadBooks(fake.api)
    expect(left.map((b) => b.id)).toEqual([kept.id])
    expect(fake.vol.has(`${LIB}/files/${doomed.id}.epub`)).toBe(false)
    expect(fake.vol.has(`${LIB}/covers/${doomed.id}.jpg`)).toBe(false)
    expect(fake.vol.has(`${LIB}/files/${kept.id}.epub`)).toBe(true)
  })

  it('LB-011 deleting an unregistered book id changes nothing', async () => {
    const fake = shelf()
    const src = '/fake/media/e.epub'
    fake.seed(src, 'e'.repeat(7))
    const book = await addBook(fake.api, { sourcePath: src, format: 'epub', title: 'e', author: '' })
    const before = [...fake.vol.keys()]

    await removeBook(fake.api, '没有这个书号')

    expect((await loadBooks(fake.api)).map((b) => b.id)).toEqual([book.id])
    expect([...fake.vol.keys()].sort()).toEqual(before.sort())
  })
})

describe('Progress and extras both live on the record', () => {
  it('LB-012 the four progress fields survive a write-read round trip, and can be wiped', async () => {
    const fake = shelf()
    const src = '/fake/media/p.epub'
    fake.seed(src, 'p'.repeat(11))
    const book = await addBook(fake.api, { sourcePath: src, format: 'epub', title: 'p', author: '' })

    await setProgress(fake.api, book.id, {
      section: 3,
      fraction: 0.25,
      cfi: 'epubcfi(/6/12!/4:1)',
      updatedAt: '2026-11-03T08:00:00.000Z'
    })
    const [read] = await loadBooks(fake.api)
    expect(read!.progress).toEqual({
      section: 3,
      fraction: 0.25,
      cfi: 'epubcfi(/6/12!/4:1)',
      updatedAt: '2026-11-03T08:00:00.000Z'
    })

    await setProgress(fake.api, book.id, null)
    const [cleared] = await loadBooks(fake.api)
    expect(cleared!.progress).toBeNull()
  })

  it('LB-014 extras keep their keys apart; updating one book leaves the other alone', async () => {
    const fake = shelf()
    const doc = '/fake/media/带页数.mobi'
    const other = '/fake/media/带章名.epub'
    fake.seed(doc, 'q'.repeat(18))
    fake.seed(other, 'r'.repeat(19))
    await addBook(fake.api, { sourcePath: doc, format: 'mobi', title: '带页数', author: '', meta: { pages: 7 } })
    const e = await addBook(fake.api, {
      sourcePath: other,
      format: 'epub',
      title: '带章名',
      author: '',
      meta: { lastChapter: '起风了' }
    })

    const before = await loadBooks(fake.api)
    expect(before.find((b) => b.format === 'mobi')?.meta).toEqual({ pages: 7 })
    expect(before.find((b) => b.format === 'epub')?.meta).toEqual({ lastChapter: '起风了' })
    // The index has no top-level field dedicated to one format
    expect(Object.keys(indexed(fake).books[0]!).sort()).toEqual(
      ['addedAt', 'author', 'cover', 'file', 'format', 'id', 'meta', 'progress', 'size', 'title']
    )

    await setProgress(fake.api, e.id, { section: 1, fraction: 0, cfi: null, updatedAt: '2026-11-05T00:00:00.000Z' })
    const after = await loadBooks(fake.api)
    expect(after.find((b) => b.format === 'mobi')?.meta).toEqual({ pages: 7 })
  })

  it('LB-015 two imports in a row: the later one does not swallow the earlier one', async () => {
    const fake = shelf()
    const a = '/fake/media/f1.epub'
    const b = '/fake/media/f2.epub'
    fake.seed(a, '1'.repeat(21))
    fake.seed(b, '2'.repeat(22))

    // The UI awaits one at a time: the next book goes only after the previous one registered
    await addBook(fake.api, { sourcePath: a, format: 'epub', title: '一本', author: '' })
    await addBook(fake.api, { sourcePath: b, format: 'epub', title: '另一本', author: '' })

    const titles = (await loadBooks(fake.api)).map((x) => x.title)
    expect(titles.sort()).toEqual(['一本', '另一本'].sort())

    // Writes queue: neither of the two back-to-back writes leaves a half file
    const list = await loadBooks(fake.api)
    await Promise.all([saveBooks(fake.api, list), saveBooks(fake.api, list)])
    expect(() => JSON.parse(fake.text(INDEX))).not.toThrow()
    expect((await loadBooks(fake.api)).length).toBe(2)
  })
})
