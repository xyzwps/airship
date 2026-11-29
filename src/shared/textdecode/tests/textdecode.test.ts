import { describe, expect, it } from 'vitest'
import { decodeText } from '@airship/textdecode'

/**
 * The TD booklet (docs/specs/textdecode.md) scenarios that only show their true colors
 * without a BOM. TD-001 / TD-004 / TD-005 / TD-006 live in
 * src/shared/textdecode/tests/decode.test.ts.
 */

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s)

describe('the BOM is checked before any encoding attempt', () => {
  it('TD-002 a UTF-16BE BOM file is judged by the BOM the same way', () => {
    // "网络" as UTF-16BE bytes: 7F51 7EDC
    const bytes = new Uint8Array([0xfe, 0xff, 0x7f, 0x51, 0x7e, 0xdc])
    expect(decodeText(bytes)).toBe('网络')
  })

  it('TD-003 the BOM is checked before UTF-8, the original defect stays fixed', () => {
    // U+8DC5 (跅) in UTF-16LE is C5 8D — which happens to be valid UTF-8 (it decodes to "ō").
    // The old RN build put UTF-16 last as a fallback, so this class of file was fooled
    // by a "successful" UTF-8 decode.
    const withBom = new Uint8Array([0xff, 0xfe, 0xc5, 0x8d])
    const withoutBom = new Uint8Array([0xc5, 0x8d])
    expect(decodeText(withBom)).toBe('跅')
    // The same bytes without the BOM: UTF-8 claims success, but hands back a different character
    expect(decodeText(withoutBom)).not.toBe('跅')
    expect(decodeText(withoutBom)).toBe('ō')
  })
})

describe('no crash when neither encoding matches', () => {
  it('TD-007 when neither UTF-8 nor GBK decodes, a result with replacement characters is returned', () => {
    const bytes = new Uint8Array([0xff, 0xff, 0xff, ...utf8('尾部还是好的')])
    const out = decodeText(bytes)
    expect(typeof out).toBe('string')
    expect(out).toContain('\uFFFD')
    // The failed position only consumes its own bytes; the rest still reads through
    expect(out.endsWith('尾部还是好的')).toBe(true)
  })
})
