// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeBook } from 'foliate-js/view.js'

/**
 * BK-032: the MOBI path is verified against a real file.
 *
 * The sample is the 《道德經》 built by `python code/make-mobi.py` (all eighty-one chapters, MOBI6,
 * uncompressed, UTF-8). What gets verified is our chain: extension → mobi → the "read bytes by
 * range" File-like of remoteFile → metadata, section count and per-section bodies all land. The
 * decompressor branches further down belong to foliate-js and are not on this booklet.
 * Typographic look belongs to `just shot` (point AIRSHIP_AUTOTEST at this file and the reader really opens it).
 */

const FIXTURE = join(__dirname, 'fixtures', '道德经.mobi')
const bytes = () => new Uint8Array(readFileSync(FIXTURE))

/** The File-like foliate wants: only slice(...).arrayBuffer() is used, bytes fetched by range */
function fileFrom(buf: Uint8Array, name: string) {
  return {
    name,
    size: buf.byteLength,
    type: 'application/octet-stream',
    arrayBuffer: async () => new Uint8Array(buf).slice().buffer,
    slice: (from?: number, to?: number) => {
      const part = new Uint8Array(buf).subarray(from ?? 0, to ?? buf.byteLength)
      return { arrayBuffer: async () => part.slice().buffer }
    }
  }
}

type OpenedBook = {
  metadata?: { title?: unknown; author?: unknown }
  sections: Array<{ id: number; size: number; createDocument(): Promise<Document> }>
}

describe('MOBI opens (BK-032)', () => {
  it('BK-032 handing out a MOBI reads title, author and sections', async () => {
    // Ask only about our side: hand this file out and the runtime gets a book with a name, sections, and working paging.
    // The three decompressor branches (none / PalmDOC LZ77 / huff) live in foliate-js — its implementation detail, not on our contract.
    const file = fileFrom(bytes(), '道德经.mobi')
    const book = (await makeBook(file as never)) as OpenedBook
    expect(String(book.metadata?.title)).toContain('道德經')
    expect(String(JSON.stringify(book.metadata?.author))).toContain('老子')
    // Title page + the 道经/德经 two books + eighty-one chapters
    expect(book.sections.length).toBe(84)
    // Every section must have content: the first version put the pagebreak at the very front, which cut out an empty page and showed a blank screen on a real open
    for (const section of book.sections) expect(section.size, `section ${section.id}`).toBeGreaterThan(0)
  }, 30_000)

  it('BK-032 the body splits by chapter; chapter one reads chapter one\'s words', async () => {
    const book = (await makeBook(fileFrom(bytes(), '道德经.mobi') as never)) as OpenedBook
    // Section 0 is the title page, section 1 is the cover page of the 「道經」 book; chapters start at section 2
    const ch1 = await book.sections[2].createDocument()
    expect(ch1.body.textContent).toContain('第一章')
    expect(ch1.body.textContent).toContain('道，可道也')
    const ch2 = await book.sections[3].createDocument()
    expect(ch2.body.textContent).toContain('天下皆知美之為美')
  }, 30_000)
})
