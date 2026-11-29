import { describe, expect, it } from 'vitest'
import { decodeText } from '../index'

/**
 * Chinese text decoding: BOM first, GBK fallback. Shared by the reader (TXT bodies)
 * and vcp (subtitles). The numbers in the titles bind to docs/specs/textdecode.md
 * (see specs/index.md).
 */

describe('encoding detection', () => {
  it('TD-004 plain UTF-8 Chinese decodes directly', () => {
    expect(decodeText(new TextEncoder().encode('测试书'))).toBe('测试书')
  })

  it('TD-006 GBK fallback (common for domestically downloaded TXT)', () => {
    const gbk = new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]) // "中文" as GBK bytes
    expect(decodeText(gbk)).toBe('中文')
  })

  it('TD-001 UTF-16LE is recognized via its BOM (without the BOM it is misread as UTF-8 mojibake)', () => {
    // "网络" as UTF-16LE bytes: 51 7F DC 7E
    const withBom = new Uint8Array([0xff, 0xfe, 0x51, 0x7f, 0xdc, 0x7e])
    expect(decodeText(withBom)).toBe('网络')
  })

  it('TD-005 the UTF-8 BOM is stripped so the document does not open with an invisible character', () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('第一章 起风了')])
    expect(decodeText(withBom)).toBe('第一章 起风了')
  })
})
