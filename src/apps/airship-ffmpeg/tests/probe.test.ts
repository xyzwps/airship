import { describe, expect, it } from 'vitest'
import { parseProbe, parseStreams, subSnippet } from '../probe'

/**
 * Ported from SelfTest.cs [3c] subtitle opening text and [3b] track-name parsing.
 * The original [3b] ran the real multi_sub.mkv; here synthesized ffmpeg stderr text is used,
 * asserting the parser itself (title / language / no cross-stream bleed) without depending on the media.
 */

const STDERR = `Input #0, matroska,webm, from 'multi_sub.mkv':
  Duration: 00:00:10.00, start: 0.000000, bitrate: 75 kb/s
  Stream #0:0: Video: hevc (Main), yuv420p(tv), 1920x1080, 25 fps, 25 tbr, 1k tbn
  Stream #0:1(eng): Subtitle: subrip (default)
    Metadata:
      title           : English
  Stream #0:2(chi): Subtitle: subrip
    Metadata:
      title           : 简体中文
  Stream #0:3(jpn): Subtitle: subrip
`

describe('[3c] Subtitle opening text', () => {
  it('srt: take the first two cues, strip <i> tags', () => {
    expect(
      subSnippet(
        '1\n00:00:00,000 --> 00:00:02,000\n第一条\n\n2\n00:00:02,000 --> 00:00:04,000\nsecond <i>line</i>\n\n3\n'
      )
    ).toBe('第一条 ／ second line')
  })

  it('ass: take only the text column of Dialogue rows, strip {} and \\N', () => {
    expect(
      subSnippet(
        '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\an2}中文第一句\nDialogue: 0,0:00:04.00,0:00:06.00,Default,,0,0,0,,第二句\\N换行\n'
      )
    ).toBe('中文第一句 ／ 第二句 换行')
  })

  it('vtt: skip the WEBVTT/Kind header', () => {
    expect(subSnippet('WEBVTT\nKind: subtitles\nLanguage: en\n\n00:00:00.000 --> 00:00:02.000\nhello there\n')).toBe(
      'hello there'
    )
  })
})

describe('[3b] Track-name parsing', () => {
  it('Language codes and Metadata titles (Chinese included)', () => {
    const streams = parseStreams(STDERR)
    const subs = streams.filter((s) => s.type === 'subtitle')
    expect(subs.length).toBe(3)
    expect(subs.map((s) => s.lang).join(',')).toBe('eng,chi,jpn')
    expect(subs.map((s) => s.title).join(',')).toBe('English,简体中文,')
  })

  it('A title never bleeds onto another stream', () => {
    const streams = parseStreams(STDERR)
    expect(
      streams
        .filter((s) => s.type !== 'subtitle')
        .map((s) => s.title)
        .join(',')
    ).toBe('')
  })

  it('VC-002 parseProbe extracts duration and format', () => {
    const info = parseProbe(STDERR, { path: 'T:/multi_sub.mkv', name: 'multi_sub.mkv', dir: 'T:', size: 1 })
    expect(info.duration).toBe(10)
    // The format stops at the first comma, matching the original regex
    expect(info.format).toBe('matroska')
    expect(info.streams.length).toBe(4)
  })
})
