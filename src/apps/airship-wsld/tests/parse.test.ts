import { describe, expect, it } from 'vitest'
import { parseImages, pullIsUpToDate, splitLogLines } from '../parse'
import { imageCreatedText, imageSizeText, imageSubtleLine, imageUsageText } from '../model'
import { sample } from './support'
import type { RawImage } from '../parse'

/**
 * Field translation (node environment): the moments and sizes wslc writes must become human-readable words,
 * and when they cannot be parsed the cell stays non-empty without raising an error.
 */

const BLANK: RawImage = {
  id: 'aaef90e06523',
  repository: 'docker.1ms.run/library/busybox',
  tag: 'latest',
  size: '',
  createdAt: '',
  createdSince: '',
  containers: '',
  digest: '<none>'
}

/** Local YYYY-MM-DD HH:mm — converted by the test itself from the same moment; what is pinned is "converted to local time" */
function localStamp(utcMs: number): string {
  const d = new Date(utcMs)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

describe('How image fields read', () => {
  it('IM-007 created time and size render human-readably; unparseable values stand there as-is', () => {
    // the real sample writes "2026-05-13 10:21:49 +0800 GMT+8" — the trailing timezone name confuses generic parsers
    const [busybox] = parseImages(sample('wslc-images.ndjson'))
    const shown = imageCreatedText(busybox!)
    expect(shown).toBe(localStamp(Date.UTC(2026, 4, 13, 10, 21, 49) - 8 * 60 * 60 * 1000))

    // an unrecognizable moment: fall back to the relative time, then to the raw string — never blank
    expect(imageCreatedText({ ...BLANK, createdAt: '很久以前', createdSince: '3 weeks ago' })).toBe('3 weeks ago')
    expect(imageCreatedText({ ...BLANK, createdAt: '很久以前', createdSince: '' })).toBe('很久以前')
    expect(imageCreatedText({ ...BLANK, createdAt: '', createdSince: '' })).toBe('—')

    // sizes read the way wslc gives them; absent means a dash
    expect(imageSizeText(busybox!)).toBe('4.45MB')
    expect(imageSizeText(BLANK)).toBe('—')
    expect(imageSubtleLine(busybox!)).toBe(`ID aaef90e06523 · created ${shown}`)
  })

  it('IM-003 IM-004 container references count when readable, otherwise read as nobody using them', () => {
    expect(imageUsageText({ ...BLANK, containers: '2' })).toBe('Used by 2 containers')
    expect(imageUsageText({ ...BLANK, containers: '12' })).toBe('Used by 12 containers')
    for (const raw of ['N/A', '', '  ', '两个', '0']) {
      expect(imageUsageText({ ...BLANK, containers: raw })).toBe('Not used by any container')
    }
    // a number written as a number (not a string) parses just as well
    const loose = parseImages('{"ID":"aaef90e06523","Repository":"r","Tag":"t","Containers":3}')
    expect(imageUsageText(loose[0]!)).toBe('Used by 3 containers')
  })

  it('WL-008 the trailing empty tail is not a line; blank lines in the middle stay', () => {
    expect(splitLogLines('')).toEqual([])
    expect(splitLogLines('\n\n')).toEqual([])
    expect(splitLogLines('a\nb\n')).toEqual(['a', 'b'])
    expect(splitLogLines('a\r\n\r\nb\r\n')).toEqual(['a', '', 'b'])
  })

  it('IM-011 IM-012 IM-013 pull results distinguish "newly downloaded", "already up to date", and no Status line', () => {
    // both of these are real wslc 3.0.1 output
    expect(pullIsUpToDate(sample('wslc-pull-new.txt'))).toBe(false)
    expect(pullIsUpToDate(sample('wslc-pull-uptodate.txt'))).toBe(true)
    // no Status line found is not an error: report as "really downloaded", never claim otherwise
    expect(pullIsUpToDate('latest: Pulling from library/busybox\n')).toBe(false)
    expect(pullIsUpToDate('')).toBe(false)
  })
})
