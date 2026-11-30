// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { TestAirship } from '@airship/sdk/testing'
import { mountUi, type Mount } from '@airship/sdk/testing'
import BooksApp from '../BooksApp'
import { version as appVersion } from '../package.json'
import { loadBooks } from '../library'
import { LIB, libraryShelf } from './helpers/fakeLibrary'

/**
 * The BK booklet (src/apps/airship-reader/specs/airship-reader.md).
 *
 * The rendering library (foliate-js) can't really run in tests, so it is swapped out wholesale
 * for a fake: the fake only records "what our code handed over, how many pages turned, where it
 * jumped to"; the assertions on layout output, TOC, font size, progress persistence, key bindings
 * and wheel all land on our own code. How real books render belongs to `just shot`.
 *
 */

interface Recorder {
  opened: unknown[]
  nextCalls: number
  prevCalls: number
  goTo: unknown[]
  styles: Array<Record<string, string>>
  index: number
}

const foliate = vi.hoisted(() => ({
  views: [] as Recorder[],
  /** Any book whose name contains this string fails to read metadata */
  fails: '',
  /** The TOC and section count the fake "parses": real parsing lives in the rendering library; this only gives our chain the shape it needs */
  toc: [{ label: '第一章 起风了', href: '0' }, { label: '第二章 河上的船', href: '1' }] as Array<{
    label: string
    href: string
  }>,
  sections: 2,
  meta: { title: '书里的标题', author: '书里的作者' },
  cover: 'image/png'
}))

vi.mock('foliate-js/view.js', () => {
  class FakeView extends HTMLElement {
    book: Record<string, unknown> | null = null
    lastLocation: { cfi: string | null } = { cfi: null }
    rec: Recorder = { opened: [], nextCalls: 0, prevCalls: 0, goTo: [], styles: [], index: 0 }
    relocateHandler: ((e: { detail: unknown }) => void) | null = null
    loadHandlers: Array<(e: unknown) => void> = []

    renderer = {
      setStyles: (styles: Record<string, string>): void => {
        this.rec.styles.push(styles)
      },
      addEventListener: (type: string, fn: (e: { detail: unknown }) => void): void => {
        if (type === 'relocate') this.relocateHandler = fn
      },
      getContents: () => [{ doc: document }]
    }

    constructor() {
      super()
      foliate.views.push(this.rec)
    }

    addEventListener(type: string, fn: (e: unknown) => void): void {
      if (type === 'load') this.loadHandlers.push(fn)
    }

    async open(book: unknown): Promise<void> {
      this.rec.opened.push(book)
      // Record what was handed over verbatim (that's exactly what BK-024 judges); meanwhile the fake
      // "parses" a book shape, because section count and TOC are what the reader consumes
      this.book = {
        ...(book as Record<string, unknown>),
        sections: Array.from({ length: foliate.sections }, (_, i) => ({ id: String(i) })),
        toc: foliate.toc,
        metadata: foliate.meta
      }
      // Section documents arrive: our code must bind keys here
      for (const fn of this.loadHandlers) fn({ detail: { doc: document } })
    }

    move(step: number): void {
      this.rec.index += step
      this.lastLocation = { cfi: `html/${this.rec.index}` }
      this.relocateHandler?.({ detail: { index: this.rec.index, fraction: 0 } })
    }

    next(): void {
      this.rec.nextCalls += 1
      this.move(1)
    }

    prev(): void {
      this.rec.prevCalls += 1
      this.move(-1)
    }

    goTo(target: unknown): void {
      this.rec.goTo.push(target)
    }

    goToFraction(): void {}

    close(): void {}
  }

  if (!customElements.get('foliate-view')) customElements.define('foliate-view', FakeView)

  return {
    makeBook: async (file: { name: string }) => {
      if (foliate.fails && file.name.includes(foliate.fails)) throw new Error('这本的元数据读不出来')
      return {
        metadata: foliate.meta,
        getCover: async () => (foliate.cover ? new Blob(['封面字节'], { type: foliate.cover }) : null)
      }
    }
  }
})

function shelf(picks?: Array<string[] | string | null>, files?: Record<string, string>): TestAirship {
  return libraryShelf({ picks, files })
}

function record(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'b1',
    title: '起风了',
    author: '堀辰雄',
    format: 'epub',
    file: 'files/b1.epub',
    cover: null,
    size: 60,
    addedAt: '2026-11-01T00:00:00.000Z',
    progress: null,
    meta: {},
    ...over
  }
}

const BOOK_BODY = '第一章 起风了\n风从河面上过来。\n\n第二章 河上的船\n船是半夜来的。'

function seed(fake: TestAirship, books: unknown[], files: Record<string, string> = {}): void {
  fake.seed(`${LIB}/library.json`, `${JSON.stringify({ version: 2, books }, null, 2)}\n`)
  for (const [name, body] of Object.entries(files)) fake.seed(`${LIB}/${name}`, body)
}

async function mount(fake: TestAirship, confirm?: boolean): Promise<Mount> {
  return mountUi(<BooksApp api={fake.api} />, { fake, confirm })
}

/** State of the shelf with one EPUB in the library */
function bookShelf(progress: unknown = null): TestAirship {
  const fake = shelf()
  seed(fake, [record({ progress })], { 'files/b1.epub': BOOK_BODY })
  return fake
}

/** Click into a book from the shelf: returns the UI and this book's rendering-library fake */
async function openBook(title: string, fake = bookShelf()): Promise<{ m: Mount; rec: Recorder }> {
  const m = await mount(fake)
  await m.press(title)
  const rec = foliate.views[foliate.views.length - 1]!
  await m.settle()
  return { m, rec }
}

function lastRec(): Recorder {
  return foliate.views[foliate.views.length - 1]!
}

beforeEach(() => {
  foliate.views = []
  foliate.fails = ''
  foliate.meta = { title: '书里的标题', author: '书里的作者' }
  foliate.cover = 'image/png'
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('What the shelf lists is that shared library index', () => {
  it('BK-001 the top reads 「Reader」 and the tagline', async () => {
    const fake = shelf()
    seed(fake, [])
    const m = await mount(fake)
    expect(m.text()).toContain('Reader')
    expect(m.text()).toContain('EPUB / MOBI, a library on this machine')
    expect(m.text()).toContain('Import books')
    m.unmount()
  })

  it('BK-002 with the shelf empty the empty-state sentence reads', async () => {
    const fake = shelf()
    seed(fake, [])
    const m = await mount(fake)
    expect(m.text()).toContain('The shelf is empty. Click Import books at the top right to try adding one.')
    m.unmount()
  })

  it('BK-004 cards read title and author, format when author is empty, title-initial placeholder when cover is missing', async () => {
    const fake = shelf()
    seed(fake, [
      record(),
      record({ id: 'b2', title: '河上的船', author: '', file: 'files/b2.epub' })
    ])
    const m = await mount(fake)
    expect(m.text()).toContain('堀辰雄')
    expect(m.text()).toContain('河上的船')
    expect(m.allByText('EPUB').length).toBe(1)
    expect(m.container.querySelectorAll('.book-card__no-cover').length).toBe(2)
    m.unmount()
  })

  it('BK-005 removal asks for confirmation first; answering "no" changes nothing', async () => {
    const fake = shelf()
    seed(fake, [record()], { 'files/b1.epub': BOOK_BODY })
    let asked = ''
    vi.spyOn(window, 'confirm').mockImplementation((message?: string) => {
      asked = message ?? ''
      return false
    })
    const m = await mount(fake)
    await m.press('Remove')
    expect(asked).toBe('Remove "起风了" from the shelf? The local copy and its cover will be deleted too.')
    expect(m.has('起风了')).toBe(true)
    expect(fake.vol.has(`${LIB}/files/b1.epub`)).toBe(true)
    expect((await loadBooks(fake.api)).length).toBe(1)
    m.unmount()
  })

  it('BK-006 after confirming, index and files are gone together', async () => {
    const fake = shelf()
    seed(fake, [record({ cover: 'covers/b1.jpg' })], {
      'files/b1.epub': BOOK_BODY,
      'covers/b1.jpg': 'JPG'
    })
    const m = await mount(fake, true)
    await m.press('Remove')

    expect((await loadBooks(fake.api)).length).toBe(0)
    expect(fake.vol.has(`${LIB}/files/b1.epub`)).toBe(false)
    expect(fake.vol.has(`${LIB}/covers/b1.jpg`)).toBe(false)
    expect(m.text()).toContain('The shelf is empty. Click Import books at the top right to try adding one.')
    m.unmount()
  })
})

describe('Import hands metadata to the library; unreadable degrades to the file name', () => {
  it('BK-007 importing MOBI: format recorded as mobi, body lands under the library files/', async () => {
    const fake = shelf([['/fake/media/起风了.mobi']], { '/fake/media/起风了.mobi': BOOK_BODY })
    const m = await mount(fake)
    await m.press('Import books')

    const [book] = await loadBooks(fake.api)
    expect(book!.format).toBe('mobi')
    expect(fake.vol.has(`${LIB}/files/${book!.id}.mobi`)).toBe(true)
    expect(book!.title).toBe('书里的标题')
    expect(m.text()).toContain('书里的标题')
    m.unmount()
  })

  it('BK-008 importing EPUB: title, author and cover all come from the book itself', async () => {
    const fake = shelf([['/fake/media/封面书.epub']], { '/fake/media/封面书.epub': 'PK 一份电子书' })
    const m = await mount(fake)
    await m.press('Import books')

    const [book] = await loadBooks(fake.api)
    expect(book!.title).toBe('书里的标题')
    expect(book!.author).toBe('书里的作者')
    expect(book!.cover).toBe(`covers/${book!.id}.png`)
    expect(fake.text(`${LIB}/covers/${book!.id}.png`)).toBe('封面字节')
    // A cover really gets drawn on the card: the address must be an image source the app window's CSP
    // allows (the cover is read into a data: URL by the backend), and its content is the library file
    // asserted above
    const img = m.container.querySelector('.book-card__cover img') as HTMLImageElement
    expect(img.src.startsWith('data:image/png;base64,'), `Cover URL uses another source: ${img.src}`).toBe(true)
    m.unmount()
  })

  it('BK-009 a book whose metadata cannot be read is imported anyway, file name as title', async () => {
    foliate.fails = '坏书'
    const fake = shelf([['/fake/media/坏书.epub']], { '/fake/media/坏书.epub': '读不懂的字节' })
    const m = await mount(fake)
    await m.press('Import books')

    const [book] = await loadBooks(fake.api)
    expect(book!.title).toBe('坏书')
    expect(book!.author).toBe('')
    expect(book!.cover).toBeNull()
    expect(m.has('坏书')).toBe(true)
    expect(m.text()).not.toContain('Import failed')
    m.unmount()
  })

  it('BK-010 importing the same book twice adds nothing', async () => {
    const body = '一本很短的书\n正文'
    const fake = shelf([['/fake/media/重复.epub'], ['/fake/media/副本.epub']], {
      '/fake/media/重复.epub': body,
      '/fake/media/副本.epub': body + '——另一本，字节数不一样'
    })
    const m = await mount(fake)
    await m.press('Import books')
    await m.press('Import books')

    // Different content → two books; re-importing the same file adds nothing (dedup keys on size and title)
    expect((await loadBooks(fake.api)).length).toBe(2)

    const again = shelf([['/fake/media/重复.epub']], { '/fake/media/重复.epub': body })
    const m2 = await mount(again)
    await m2.press('Import books')
    await m2.press('Import books')
    expect((await loadBooks(again.api)).length).toBe(1)
    m.unmount()
    m2.unmount()
  })
})

describe('The reader toolbar and font size', () => {
  function reader(progress: unknown = null): Promise<Mount> {
    const fake = shelf()
    fake.seed(`${LIB}/library.json`, `${JSON.stringify({ version: 2, books: [record({ progress })] }, null, 2)}\n`)
    fake.seed(`${LIB}/files/b1.epub`, BOOK_BODY)
    return mountUi(<BooksApp api={fake.api} />, { fake })
  }

  it('BK-016 the back icon button in the top bar returns to the shelf when clicked', async () => {
    const m = await reader()
    await m.press('起风了')
    const back = m.field('Back')
    expect(back, 'the top bar should carry a back-to-shelf icon button').not.toBeNull()
    // A pure icon button: tooltip and accessible name must both speak
    expect(back!.getAttribute('title')).toBe('Back to shelf')
    expect(back!.getAttribute('aria-label')).toBe('Back to shelf')
    await m.pressIn('.icon-btn')
    expect(m.text()).toContain('Import books')
    m.unmount()
  })

  it('BK-031 the top bar has no page-turn buttons', async () => {
    const m = await reader()
    await m.press('起风了')
    expect(m.text()).not.toContain('Previous page')
    expect(m.text()).not.toContain('Next page')
    // What remains is all essentials
    expect(m.field('Back')).not.toBeNull()
    expect(m.text()).toContain('Contents')
    expect(m.text()).toContain('A＋')
    m.unmount()
  })

  it('BK-017 the title goes to the middle of the title bar; the bottom row reads which section and overall progress', async () => {
    const fake = shelf()
    fake.seed(`${LIB}/library.json`, `${JSON.stringify({ version: 2, books: [record({ progress: null })] }, null, 2)}
`)
    fake.seed(`${LIB}/files/b1.epub`, BOOK_BODY)
    const m = await mountUi(<BooksApp api={fake.api} />, { fake })
    await m.press('起风了')
    await m.settle()

    // Title and author go to the middle of the title bar (drawn by the host in the app window, see SH-019)
    expect(fake.windowTitles.at(-1)).toBe('起风了 · 堀辰雄')
    // The toolbar no longer repeats the book title
    expect(m.container.querySelector('.books-reader__title')).toBeNull()

    // Bottom row: which section of how many + overall percentage
    const hint = m.container.querySelector('.books-reader__hint')!.textContent!.replace(/\s+/g, ' ')
    expect(hint).toContain('Section 1 of 2')
    expect(hint).toMatch(/about \d+%/)

    await m.pressIn('.icon-btn')
    await m.settle()
    expect(fake.windowTitles.at(-1)).toBeNull()
    m.unmount()
  })

  it('BK-018 font size steps 10% a notch; disabled at the 140% and 80% ends', async () => {
    const m = await reader()
    await m.press('起风了')
    expect(m.text()).toContain('100%')
    await m.press('A＋')
    expect(m.text()).toContain('110%')
    for (let i = 0; i < 5; i++) await m.press('A＋')
    expect(m.text()).toContain('140%')
    expect(m.byText('A＋').disabled).toBe(true)

    for (let i = 0; i < 10; i++) await m.press('A−')
    expect(m.text()).toContain('80%')
    expect(m.byText('A−').disabled).toBe(true)
    m.unmount()
  })

  it('BK-019 a font-size change goes to settings immediately; reopening keeps that value', async () => {
    const fake = shelf()
    fake.seed(`${LIB}/library.json`, `${JSON.stringify({ version: 2, books: [record()] }, null, 2)}\n`)
    fake.seed(`${LIB}/files/b1.epub`, BOOK_BODY)
    const m = await mountUi(<BooksApp api={fake.api} />, { fake })
    await m.press('起风了')
    await m.press('A＋')
    await m.press('A＋')
    expect(m.text()).toContain('120%')
    expect(fake.settingsStore['prefs']).toEqual({ fontScale: 1.2 })
    m.unmount()

    const again = await mountUi(<BooksApp api={fake.api} />, { fake })
    await again.press('起风了')
    expect(again.text()).toContain('120%')
    again.unmount()
  })

  it('BK-020 with chapters the Contents button carries the count; expanding shows chapter names, clicking one jumps there', async () => {
    const { m, rec } = await openBook('起风了')
    expect(m.text()).toContain('Contents 2')
    await m.press('Contents')
    expect(m.text()).toContain('第一章 起风了')
    expect(m.text()).toContain('第二章 河上的船')
    await m.press('第二章 河上的船')
    // On open it first jumps to the saved location; this jump is the chapter that was clicked
    expect(rec.goTo[rec.goTo.length - 1]).toBe('1')
    // Contents collapses right after the jump
    expect(m.has('第一章 起风了')).toBe(false)
    m.unmount()
  })

  it('BK-021 before any chapter is read the Contents button is inert', async () => {
    foliate.toc = []
    const fake = shelf()
    fake.seed(
      `${LIB}/library.json`,
      `${JSON.stringify({ version: 2, books: [record({ id: 'e1', title: '一本EPUB', format: 'epub', file: 'files/e1.epub' })] }, null, 2)}\n`
    )
    fake.seed(`${LIB}/files/e1.epub`, 'PK 一份电子书')
    const m = await mount(fake)
    await m.press('一本EPUB')
    expect(m.byText('Contents').disabled).toBe(true)
    foliate.toc = [{ label: '第一章 起风了', href: '0' }, { label: '第二章 河上的船', href: '1' }]
    m.unmount()
  })
})

describe('What goes out is a read-by-range file', () => {
  it('BK-024 opening an EPUB hands out a read-by-range file, not the whole content', async () => {
    const fake = shelf()
    const bytes = 'PK' + 'x'.repeat(118)
    fake.seed(
      `${LIB}/library.json`,
      `${JSON.stringify({ version: 2, books: [record({ id: 'e1', title: '一本EPUB', format: 'epub', file: 'files/e1.epub', size: bytes.length })] }, null, 2)}\n`
    )
    fake.seed(`${LIB}/files/e1.epub`, bytes)
    const m = await mount(fake)
    await m.press('一本EPUB')
    await m.settle()

    const file = lastRec().opened[0] as { name: string; size: number; slice(from?: number, to?: number): { arrayBuffer(): Promise<ArrayBuffer> } }
    expect(file.name).toBe('一本EPUB')
    expect(file.size).toBe(bytes.length)
    // Asking for just the first four bytes works too, thanks to the runtime's range read
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer())
    expect(new TextDecoder().decode(head)).toBe('PKxx')
    m.unmount()
  })

  it('BK-025 with no cover the card placeholders with the title head; with a cover URL it draws the image', async () => {
    const fake = shelf()
    seed(fake, [record({ cover: 'covers/b1.jpg' })], { 'covers/b1.jpg': 'JPG' })
    const m = await mount(fake)
    const img = m.container.querySelector('.book-card__cover img') as HTMLImageElement
    expect(img.src.startsWith('data:image/jpeg;base64,')).toBe(true)
    expect(atob(img.src.split(',')[1]!)).toBe('JPG')
    m.unmount()

    const bare = shelf()
    seed(bare, [record()])
    const m2 = await mount(bare)
    expect(m2.container.querySelector('.book-card__cover img')).toBeNull()
    expect(m2.container.querySelector('.book-card__no-cover')?.textContent).toBe('起风了')
    m2.unmount()
  })
})

describe('Resuming lands where you left off; paging writes back to the shared index', () => {
  it('BK-026 if the last progress has a CFI, pass that CFI; only the section number otherwise', async () => {
    const withCfi = await openBook('起风了', bookShelf({ section: 4, fraction: 0.5, cfi: 'epubcfi(/6/12!)', updatedAt: '2026-11-03T00:00:00.000Z' }))
    expect(withCfi.rec.goTo).toEqual(['epubcfi(/6/12!)'])
    withCfi.m.unmount()

    const noCfi = await openBook('起风了', bookShelf({ section: 1, fraction: 0, cfi: null, updatedAt: '2026-11-03T00:00:00.000Z' }))
    expect(noCfi.rec.goTo).toEqual([1])
    noCfi.m.unmount()
  })

  it('BK-027 turn a page, go back to the shelf, and the progress is already written into the shared index', async () => {
    const fake = shelf()
    seed(fake, [record()], { 'files/b1.epub': BOOK_BODY })
    const m = await mount(fake)
    await m.press('起风了')
    await m.key('ArrowRight')
    await m.pressIn('.icon-btn')  // the back-to-shelf button is a pure icon button

    const [book] = await loadBooks(fake.api)
    expect(book!.progress?.section).toBe(1)
    expect(book!.progress?.cfi).toBe('html/1')
    m.unmount()
  })
})

describe('Paging input', () => {
  it('BK-028 arrow right pages forward, arrow left back, and space counts as forward', async () => {
    const { m, rec } = await openBook('起风了')
    await m.key('ArrowRight')
    expect(rec.nextCalls).toBe(1)
    await m.key('ArrowLeft')
    expect(rec.prevCalls).toBe(1)
    await m.key(' ')
    expect(rec.nextCalls).toBe(2)
    // Combos held with Ctrl do not count as paging
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true, bubbles: true }))
    })
    expect(rec.nextCalls).toBe(2)
    m.unmount()
  })

  it('BK-029 a wheel scroll under one notch does not page; a full notch pages once', async () => {
    const { m, rec } = await openBook('起风了')
    const wheel = (deltaY: number): Promise<void> =>
      act(async () => {
        document.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true }))
      })
    await wheel(40)
    expect(rec.nextCalls).toBe(0)
    await wheel(110)
    // The wheel drains its budget every 220ms: wait real time, don't rely on settle()'s spinning (flaky red under load)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 260))
    })
    expect(rec.nextCalls).toBe(1)
    m.unmount()
  })

  it('BK-030 close one book, open another; paging only affects the current book', async () => {
    const fake = shelf()
    seed(fake, [
      record(),
      record({ id: 'b2', title: '河上的船', file: 'files/b2.epub' })
    ], { 'files/b1.epub': BOOK_BODY, 'files/b2.epub': '第一章 船\n正文' })
    const m = await mount(fake)

    await m.press('起风了')
    await m.settle()
    const first = foliate.views[0]!
    await m.key('ArrowRight')
    expect(first.nextCalls).toBe(1)

    await m.pressIn('.icon-btn')  // the back-to-shelf button is a pure icon button
    await m.press('河上的船')
    await m.settle()
    const second = foliate.views[1]!
    await m.key('ArrowRight')
    await m.key('ArrowRight')
    expect(second.nextCalls).toBe(2)
    // The closed book stops taking keys
    expect(first.nextCalls).toBe(1)
    m.unmount()
  })
})

describe('Reader speaks Chinese (the SDK language machinery, book lang.md)', () => {
  it('BK-033 switching to 简体中文 turns the shelf Chinese', async () => {
    const fake = shelf()
    seed(fake, [])
    const m = await mount(fake)
    await m.press('Settings')
    await m.select('Language', 'zh')
    await m.press('返回')
    expect(m.text()).toContain('阅读器')
    expect(m.text()).toContain('EPUB / MOBI，本机上的书库')
    expect(m.text()).toContain('导入图书')
    expect(m.text()).toContain('书架还是空的。点右上角「导入图书」试着加一本。')
    expect(document.documentElement.lang).toBe('zh-CN')
    m.unmount()
  })

  it('BK-034 a sentence already on screen re-paints in Chinese after the switch', async () => {
    // Picking a file the volume does not hold: the size probe answers null, the import fails,
    // and the strip carries our thrown sentence — stored raw, translated only when painted
    const fake = shelf([['/fake/media/没了.epub']], {})
    const m = await mount(fake)
    await m.press('Import books')
    expect(m.text()).toContain('Cannot read file: /fake/media/没了.epub')

    await m.press('Settings')
    await m.select('Language', 'zh')
    await m.press('返回')
    expect(m.text()).toContain('无法读取文件：/fake/media/没了.epub')
    m.unmount()
  })

  it('BK-035 the language choice is remembered by this app alone', async () => {
    const fake = shelf()
    seed(fake, [])
    const m = await mount(fake)
    await m.press('Settings')
    await m.select('Language', 'zh')
    expect(fake.settingsStore['lang']).toBe('zh')
    m.unmount()

    const fake2 = shelf()
    seed(fake2, [])
    fake2.settingsStore['lang'] = 'zh'
    const m2 = await mount(fake2)
    await m2.settle()
    // Fresh launch, nobody touched the switcher: the shelf opens in Chinese
    expect(m2.text()).toContain('导入图书')
    expect(m2.text()).toContain('书架还是空的。点右上角「导入图书」试着加一本。')
    expect(document.documentElement.lang).toBe('zh-CN')
    // And the settings view's language line shows 简体中文
    await m2.press('设置')
    const sel = m2.field('语言') as HTMLSelectElement
    expect(sel.selectedOptions[0]?.textContent).toBe('简体中文')
    m2.unmount()
  })
})

describe('The settings view lives inside the app', () => {
  it('BK-036 the settings view opens from either screen and reads its three lines', async () => {
    const fake = bookShelf()
    const m = await mount(fake)

    await m.press('Settings')
    expect(m.text()).toContain('Language')
    expect(m.text()).toContain('Theme')
    expect(m.text()).toMatch(/Version \d+\.\d+\.\d+/)
    expect(m.field('Language')).not.toBeNull()
    expect(m.field('Theme')).not.toBeNull()
    await m.press('Back')
    expect(m.text()).toContain('Import books')

    // Same view from inside an open book: the reader keeps its position behind the overlay
    await m.press('起风了')
    await m.settle()
    await m.key('ArrowRight')
    const rec = lastRec()
    expect(rec.nextCalls).toBe(1)
    const views = foliate.views.length
    await m.press('Settings')
    expect(m.text()).toContain('Language')
    expect(m.text()).toContain('Theme')
    expect(m.text()).toMatch(/Version \d+\.\d+\.\d+/)
    await m.press('Back')
    expect(foliate.views.length).toBe(views)
    expect(m.text()).toContain('Contents')
    await m.key('ArrowRight')
    expect(rec.nextCalls).toBe(2)
    m.unmount()
  })

  it('BK-037 the version line reads this app\'s own version number', async () => {
    const fake = shelf()
    seed(fake, [])
    const m = await mount(fake)
    await m.press('Settings')
    expect(m.text()).toContain(`Version ${appVersion}`)
    m.unmount()
  })

  it('BK-038 a theme chosen in settings holds and survives a relaunch', async () => {
    const fake = shelf()
    seed(fake, [])
    const m = await mount(fake)
    await m.press('Settings')
    await m.select('Theme', 'light')
    await m.settle()
    expect(document.documentElement.dataset.theme).toBe('light')
    await m.select('Theme', 'dark')
    await m.settle()
    expect(document.documentElement.dataset.theme).toBe('dark')
    m.unmount()

    // Same fake = same settings file: a relaunch opens dark and the line reads Dark again
    const m2 = await mount(fake)
    await m2.settle()
    expect(document.documentElement.dataset.theme).toBe('dark')
    await m2.press('Settings')
    expect((m2.field('Theme') as HTMLSelectElement).value).toBe('dark')
    m2.unmount()
  })
})
