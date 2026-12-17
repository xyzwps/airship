/**
 * Chinese text decoding — a shared package managed under the external-dependency rules.
 *
 * Why it lives in the shared layer: the reader needs it for TXT bodies and vcp needs
 * it for srt/ass subtitles — two consumers, the same set of pitfalls (GBK, UTF-16 BOM).
 * Hosting it inside either app would force the other to copy it.
 *
 * Order: BOM → strict UTF-8 → GBK → lenient UTF-8.
 * BOM must be checked first: UTF-16 Chinese bytes often "succeed" under strict UTF-8,
 * so a run of mojibake is returned before UTF-16 ever gets a turn — leaving UTF-16 as
 * the last fallback is wrong.
 */

export const TEXTDECODE_API_VERSION = 1

/** Decode a chunk of text that may be GBK / UTF-8 / UTF-16 Chinese. */
export function decodeText(bytes: Uint8Array): string {
  // UTF-16LE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    try {
      return new TextDecoder('utf-16le').decode(bytes.subarray(2))
    } catch {
      /* kernel without utf-16le support: fall through */
    }
  }
  // UTF-16BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    try {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2))
    } catch {
      /* same as above */
    }
  }
  // UTF-8 BOM: strip it, otherwise the body starts with an invisible character
  const body =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes

  const bad = /\uFFFD/
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(body)
  if (!bad.test(utf8)) return utf8

  try {
    const gbk = new TextDecoder('gbk').decode(body)
    if (!bad.test(gbk)) return gbk
  } catch {
    /* this kernel does not support gbk */
  }
  return utf8
}