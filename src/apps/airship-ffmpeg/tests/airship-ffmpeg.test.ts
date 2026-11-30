import { describe, expect, it } from 'vitest'
import { build, checks, defaultOutPath, display, fpath, audioFilters, videoFilters, type Note } from '../command'
import { detailText, forTarget, fromState, JobQueue, statusText, uniquePath, type JobSpec } from '../jobs'
import { feedProgress } from '../runner'
import { createState, type AppState, type ProbeInfo, type StreamInfo } from '../state'

/**
 * The "command and queue" entries of the VC booklet (src/apps/airship-ffmpeg/specs/airship-ffmpeg.md):
 * pure functions — no UI, no real ffmpeg.
 * The earlier batch ported from the Avalonia edition (the three command/probe/jobs files) sits beside this one;
 * cases pinned to the same contracts carry booklet IDs, and un-IDed coverage simply has no booklet entry yet.
 */

function st(index: number, rel: number, type: string, codec: string, over: Partial<StreamInfo> = {}): StreamInfo {
  return {
    index,
    rel,
    type,
    lang: '',
    codec,
    w: 0,
    h: 0,
    fps: 0,
    channels: 0,
    sampleRate: 0,
    bitrate: 0,
    isDefault: false,
    forced: false,
    attachedPic: false,
    title: '',
    ...over
  }
}

function probe(streams: StreamInfo[], over: Partial<ProbeInfo> = {}): ProbeInfo {
  return {
    path: 'T:/media/片源.mp4',
    name: '片源.mp4',
    dir: 'T:/media',
    size: 1 << 20,
    duration: 100,
    durationText: '00:01:40',
    bitrate: 5000,
    format: 'mov,mp4',
    streams,
    ...over
  }
}

const FULL = (): ProbeInfo =>
  probe([
    st(0, 0, 'video', 'hevc', { w: 3840, h: 2160, fps: 25 }),
    st(1, 0, 'audio', 'aac', { lang: 'chi', isDefault: true }),
    st(2, 1, 'audio', 'aac', { lang: 'eng' }),
    st(3, 0, 'subtitle', 'subrip', { lang: 'chi' }),
    st(4, 1, 'subtitle', 'hdmv_pgs_subtitle', { lang: 'eng' })
  ])

function opened(p: ProbeInfo = FULL()): AppState {
  const s = createState()
  s.probe = p
  s.keep.videoRel = 0
  s.keep.audioRels.push(0)
  s.out.path = 'T:/media/片源.mp4.out.mp4'
  return s
}

function noteOf(notes: Note[], level: Note['level'], fragment: string): Note | undefined {
  return notes.find((n) => n.level === level && n.msg.includes(fragment))
}

function indexOfPair(args: string[], flag: string): string {
  const i = args.indexOf(flag)
  return i < 0 ? '' : args[i + 1]!
}

describe('Which streams to keep', () => {
  it('VC-009 No picture means -vn, no sound means -an', () => {
    const s = opened()
    s.keep.videoRel = null
    s.keep.audioRels = []
    const args = build(s)
    expect(args).toContain('-vn')
    expect(args).toContain('-an')
    expect(args).not.toContain('-map')

    const only = opened()
    only.keep.audioRels = []
    const second = build(only)
    expect(second).toContain('-map')
    expect(second).toContain('-an')
    expect(second).not.toContain('-vn')
  })

  it('VC-010 The number of kept audio tracks decides how many -map 0:a there are', () => {
    const s = opened()
    s.keep.audioRels = [0, 1]
    const args = build(s)
    expect(args.filter((a) => a === '-map')).toHaveLength(3)
    expect(args).toContain('0:a:0')
    expect(args).toContain('0:a:1')
  })

  it('VC-011 An embedded soft subtitle maps by the relative index within its type', () => {
    const s = opened()
    s.keep.subs.push({ embedded: true, rel: 0, extId: 0, path: '', name: '' })
    s.keep.subMode = 'soft'
    const args = build(s)
    expect(args).toContain('0:s:0')
  })

  it('VC-012 External subtitles are numbered by the order their -i appears; map uses that input index', () => {
    const s = opened()
    s.extSubs.push(
      { embedded: false, rel: 0, extId: 0, path: 'T:/media/第一份.srt', name: '' },
      { embedded: false, rel: 0, extId: 1, path: 'T:/media/第二份.srt', name: '' }
    )
    s.keep.subs.push({ embedded: false, rel: 0, extId: 1, path: 'T:/media/第二份.srt', name: '' })
    s.keep.subMode = 'soft'
    const args = build(s)

    // The source file is input 0; the two external files follow in order → the second external one is input 2
    expect(args.filter((a) => a === '-i')).toHaveLength(3)
    expect(args[args.indexOf('-i', args.indexOf('-i') + 1) + 1]).toBe('T:/media/第一份.srt')
    expect(args).toContain('2:s:0')
    expect(args).not.toContain('1:s:0')
  })

  it('VC-013 A bitmap subtitle in mkv can only be copied verbatim', () => {
    const s = opened()
    s.out.container = 'mkv'
    s.keep.subs.push({ embedded: true, rel: 1, extId: 0, path: '', name: '' })
    s.keep.subMode = 'soft'
    expect(indexOfPair(build(s), '-c:s')).toBe('copy')
  })
})

describe('The processing chain reaches the command', () => {
  it('VC-014 Only switched-on filters enter -vf, in the order scale, pad, eq, drawtext, fps', () => {
    const s = opened()
    s.scale.on = true
    s.scale.p = 1080
    s.fps.on = true
    s.fps.v = 30
    s.eq.on = true
    const vf = videoFilters(s)
    expect(vf).toEqual(['scale=-2:1080', 'eq=brightness=0:contrast=1:saturation=1', 'fps=fps=30'])
    expect(display(build(s))).toContain('-vf scale=-2:1080,eq=brightness=0:contrast=1:saturation=1,fps=fps=30')

    const off = opened()
    expect(videoFilters(off)).toEqual([])
    expect(build(off)).not.toContain('-vf')
  })

  it('VC-015 Fast seek puts -ss before the input, slow seek after it; -to is always after the input', () => {
    const fast = opened()
    fast.trim.on = true
    fast.trim.ss = '00:01:00'
    fast.trim.to = '00:02:30'
    fast.trim.fast = true
    const a = build(fast)
    expect(a.indexOf('-ss')).toBeLessThan(a.indexOf('-i'))
    expect(a.indexOf('-to')).toBeGreaterThan(a.indexOf('-i'))

    const slow = opened()
    slow.trim.on = true
    slow.trim.ss = '00:01:00'
    slow.trim.fast = false
    const b = build(slow)
    expect(b.indexOf('-ss')).toBeGreaterThan(b.indexOf('-i'))
    expect(b.filter((x) => x === '-ss')).toHaveLength(1)
  })

  it('VC-016 Filter paths: forward slashes, escaped colon, wrapped in single quotes', () => {
    expect(fpath('C:/Windows/Fonts/msyh.ttc')).toBe("'C\\:/Windows/Fonts/msyh.ttc'")
    expect(fpath('T:\\字幕\\第一份.srt')).toBe("'T\\:/字幕/第一份.srt'")
    const s = opened()
    s.keep.subMode = 'burn'
    s.keep.subs.push({ embedded: false, rel: 0, extId: 0, path: 'C:/字幕 第一.srt', name: '' })
    expect(display(build(s))).toContain("subtitles=filename='C\\:/字幕 第一.srt'")
  })

  it('VC-017 Watermark default font and the four corner positions', () => {
    const s = opened()
    s.text.on = true
    s.text.t = '我的水印'
    s.text.pos = 'Top right'
    const vf = videoFilters(s)
    expect(vf[0]).toContain("drawtext=text='我的水印'")
    expect(vf[0]).toContain("'C\\:/Windows/Fonts/msyh.ttc'")
    expect(vf[0]).toContain('x=w-tw-24:y=24')
  })

  it('VC-018 Volume and loudness chain into two filters, but no -af when no audio is kept', () => {
    const s = opened()
    s.vol.on = true
    s.vol.v = 2
    s.loud.on = true
    expect(audioFilters(s)).toEqual(['volume=2', 'loudnorm=I=-16:TP=-1.5:LDI=11'])
    expect(build(s)).toContain('-af')

    s.keep.audioRels = []
    expect(build(s)).not.toContain('-af')
  })
})

describe('Encoding, container and the output name', () => {
  it('VC-019 nvenc gets -cq, x264-style codecs get -crf, straight copy gets neither', () => {
    const s = opened()
    s.out.vcodec = 'libx264'
    s.out.crf = '23'
    expect(indexOfPair(build(s), '-crf')).toBe('23')
    expect(build(s)).not.toContain('-cq')

    const nv = opened()
    nv.out.vcodec = 'hevc_nvenc'
    nv.out.crf = '23'
    expect(indexOfPair(build(nv), '-cq')).toBe('23')
    expect(build(nv)).not.toContain('-crf')

    const cp = opened()
    cp.out.vcodec = 'copy'
    expect(build(cp)).not.toContain('-crf')
    expect(build(cp)).not.toContain('-cq')
    expect(build(cp)).not.toContain('-preset')
  })

  it('VC-020 Pixel format and faststart each have their own conditions', () => {
    const mp4 = opened()
    expect(build(mp4)).toContain('-pix_fmt')
    expect(build(mp4)).toContain('-movflags')

    // Straight video copy: neither the pixel format nor the moov atom moves
    const copy = opened()
    copy.out.vcodec = 'copy'
    expect(build(copy)).not.toContain('-pix_fmt')
    expect(build(copy)).not.toContain('-movflags')

    // Non-mp4 containers get no faststart
    const mkv = opened()
    mkv.out.container = 'mkv'
    expect(build(mkv)).not.toContain('-movflags')

    // No picture kept → no pixel format
    const noVideo = opened()
    noVideo.keep.videoRel = null
    expect(build(noVideo)).not.toContain('-pix_fmt')
  })

  it('VC-021 Audio bitrate only when re-encoding audio; extra args sit before the output path, which is always last', () => {
    const s = opened()
    s.out.extra = '-max_muxing_queue_size 1024'
    const args = build(s)
    expect(indexOfPair(args, '-b:a')).toBe('192k')
    expect(args).toContain('-max_muxing_queue_size')
    expect(args[args.length - 1]).toBe('T:/media/片源.mp4.out.mp4')

    const copyAudio = opened()
    copyAudio.out.acodec = 'copy'
    expect(build(copyAudio)).not.toContain('-b:a')

    const empty = opened()
    empty.out.path = ''
    expect(build(empty)[build(empty).length - 1]).toBe('out.mp4')
  })

  it('VC-022 Command-line display: arguments with spaces or quotes get double quotes; inner quotes are escaped', () => {
    expect(display(['-i', 'T:/a b.mp4'])).toBe('ffmpeg -i "T:/a b.mp4"')
    expect(display(['-vf', `drawtext=text='说"唱"'`])).toBe('ffmpeg -vf "drawtext=text=\'说\\"唱\\"\'"')
    expect(display(['-y', '-an'])).toBe('ffmpeg -y -an')
  })

  it('VC-023 The level inside the output name: _1080p or _2160p when on, that segment absent when off', () => {
    const p1080 = opened()
    p1080.scale.on = true
    p1080.scale.p = 1080
    defaultOutPath(p1080)
    expect(p1080.out.path).toBe('T:/media/片源_1080p.mp4')

    const p2160 = opened()
    p2160.scale.on = true
    p2160.scale.p = 2160
    defaultOutPath(p2160)
    expect(p2160.out.path).toBe('T:/media/片源_2160p.mp4')

    // Scaling off → the name carries no such segment
    const plain = opened()
    defaultOutPath(plain)
    expect(plain.out.path).toBe('T:/media/片源.mp4')
  })
})

describe('Checks', () => {
  it('VC-025 With no video opened, that one sentence is all it reads', () => {
    const s = createState()
    expect(checks(s, null)).toEqual([{ level: 'error', msg: 'No video has been opened yet.' }])
  })

  it('VC-026 No output path given', () => {
    const s = opened()
    s.out.path = ''
    expect(noteOf(checks(s, null), 'error', 'No output path given')?.msg).toBe('No output path given.')
  })

  it('VC-027 Not a single stream kept', () => {
    const s = opened()
    s.keep.videoRel = null
    s.keep.audioRels = []
    expect(noteOf(checks(s, null), 'error', 'empty file')?.msg).toBe('No stream is kept; the output would be an empty file.')
  })

  it('VC-028 Audio set to copy while volume is on: an error plus "Use aac"', () => {
    const s = opened()
    s.out.acodec = 'copy'
    s.vol.on = true
    const note = noteOf(checks(s, null), 'error', 'currently set to copy')
    expect(note?.msg).toBe('Volume/loudness filters require re-encoding the audio; the audio is currently set to copy.')
    expect(note?.fixLabel).toBe('Use aac')
    s.out.acodec = note!.fix!.kind === 'acodec' ? note!.fix!.value : s.out.acodec
    expect(noteOf(checks(s, null), 'error', 'currently set to copy')).toBeUndefined()
  })

  it('VC-029 Volume plus loudness is only a reminder; it does not block the run', () => {
    const s = opened()
    s.vol.on = true
    s.loud.on = true
    const note = noteOf(checks(s, null), 'warn', 'override the manual')
    expect(note?.msg).toBe('Volume and loudness normalization are both on; normalization will override the manual multiplier.')
    expect(note?.fixLabel).toBeUndefined()
  })

  it('VC-030 An end time that is not after the start time errors out; equal counts too', () => {
    const s = opened()
    s.trim.on = true
    s.trim.ss = '00:02:00'
    s.trim.to = '00:01:30'
    expect(noteOf(checks(s, null), 'error', 'End time is earlier')?.msg).toBe('End time is earlier than the start time.')

    s.trim.to = '00:02:00'
    expect(noteOf(checks(s, null), 'error', 'End time is earlier')?.msg).toBe('End time is earlier than the start time.')

    s.trim.to = '00:02:01'
    expect(noteOf(checks(s, null), 'error', 'End time is earlier')).toBeUndefined()
  })

  it('VC-031 Output already exists: the size is read out, and "Save under a new name" renames it in one click', () => {
    const s = opened()
    s.out.path = 'T:/media/已存在.mp4'
    const note = noteOf(checks(s, { size: 5 * 1048576 }), 'warn', 'Output file already exists')
    expect(note?.msg).toBe('Output file already exists (5.0 MB); running will overwrite it directly.')
    expect(note?.fixLabel).toBe('Save under a new name')
    expect(noteOf(checks(s, null), 'warn', 'Output file already exists')).toBeUndefined()
  })

  it('VC-032 Output same as the source (differing case or slashes still count)', () => {
    const s = opened(probe(FULL().streams, { path: 'T:/media/片源.mp4' }))
    s.out.path = 't:\\media\\片源.mp4'
    expect(noteOf(checks(s, null), 'error', 'destroy the source')?.msg).toBe('Output path is the same as the source file; it would destroy the source.')
  })

  it('VC-038 Text soft subs in mp4 are only a reminder, with a one-click switch to mkv', () => {
    const s = opened()
    s.keep.subs.push({ embedded: true, rel: 0, extId: 0, path: '', name: '' })
    s.keep.subMode = 'soft'
    const info = noteOf(checks(s, null), 'info', 'mov_text')
    expect(info?.fixLabel).toBe('Switch to mkv')
    const bitmap = noteOf(checks(s, null), 'error', 'cannot hold')
    expect(bitmap).toBeUndefined()
  })

  it('VC-039 Burning embedded subtitles extracts a temp file first — this note is written for the user', () => {
    const s = opened()
    s.keep.subMode = 'burn'
    s.keep.subs.push({ embedded: true, rel: 0, extId: 0, path: '', name: '' })
    expect(noteOf(checks(s, null), 'info', 'extracted to a temp srt')).toBeTruthy()
  })

  it('VC-040 A 4K source with scaling off: a reminder that CPU encoding will be slow', () => {
    const s = opened()
    expect(noteOf(checks(s, null), 'info', '4K')?.fixLabel).toBe('Downscale to 1080p')
    s.scale.on = true
    s.scale.p = 1080
    expect(noteOf(checks(s, null), 'info', '4K')).toBeUndefined()
  })

  it('VC-041 With no issue at all, no notes are produced', () => {
    const s = opened(probe([st(0, 0, 'video', 'hevc', { w: 1920, h: 1080 })]))
    s.out.path = 'T:/media/新名字.mkv'
    s.out.container = 'mkv'
    s.keep.subs = []
    expect(checks(s, null)).toEqual([])
  })
})

describe('What the queue reads out', () => {
  function job(over: Partial<JobSpec> = {}) {
    return {
      id: 'j1',
      no: 1,
      title: '片源.mp4',
      args: [],
      outPath: 'T:/media/片源.mp4',
      durationSec: 100,
      tempFiles: [],
      state: 'queued' as const,
      error: '',
      note: '',
      outSize: 0,
      pct: 0,
      speed: '',
      startedAt: null,
      finishedAt: null,
      ...over
    }
  }

  it('VC-042 Each of the six states reads its own phrase', () => {
    expect(statusText(job())).toBe('Queued')
    expect(statusText(job({ state: 'running' }))).toBe('Starting')
    expect(statusText(job({ state: 'running', startedAt: Date.now() - 1000, pct: 42 }))).toBe('Running 42%')
    expect(statusText(job({ state: 'done', outSize: 5 * 1048576 }))).toBe('Done 5.0 MB')
    expect(statusText(job({ state: 'error' }))).toBe('Failed')
    expect(statusText(job({ state: 'killed' }))).toBe('Stopped')
    expect(statusText(job({ state: 'cancelled' }))).toBe('Cancelled')
  })

  it('VC-043 The running row reads the speed factor, the time left and the time elapsed', () => {
    const j = job({ state: 'running', startedAt: Date.now() - 10_000, pct: 50, speed: '2.50x' })
    const text = detailText(j)
    expect(text).toContain('2.50x')
    expect(text).toContain('about 0:10 left')
    expect(text).toContain('10 s elapsed')
    // Right after the start the remaining time cannot be estimated yet
    expect(detailText(job({ state: 'running', startedAt: Date.now() - 1000, pct: 1 }))).toBe('1 s elapsed')
  })

  it('VC-044 The failed row reads the last error line; with no error text at all it reads "Failed"', () => {
    expect(detailText(job({ state: 'error', error: '第一行\nerror: 输出写不进去\n' }))).toBe('error: 输出写不进去')
    expect(detailText(job({ state: 'error', error: '\n  \n' }))).toBe('Failed')
    expect(detailText(job({ note: 'Output name clashed, renamed to 片源_2.mp4' }))).toBe('Output name clashed, renamed to 片源_2.mp4')
  })

  it('VC-055 Progress derives from out_time, capped at 99.5; only progress=end counts as done', () => {
    const j = job()
    feedProgress(j, 'out_time=00:00:50.000000')
    expect(j.pct).toBe(50)
    feedProgress(j, 'speed=3.20x')
    expect(j.speed).toBe('3.20x')
    feedProgress(j, 'out_time=00:05:00.000000')
    expect(j.pct).toBe(99.5)
    feedProgress(j, 'frame=123')
    expect(j.pct).toBe(99.5)
    feedProgress(j, 'progress=end')
    expect(j.pct).toBe(100)
    // A zero timestamp does not move the percentage
    j.pct = 7
    feedProgress(j, 'out_time=00:00:00.000000')
    expect(j.pct).toBe(7)
  })
})

describe('Submit and batch', () => {
  it('VC-056 Submitting with no video opened says exactly this', () => {
    const s = createState()
    const { spec, error } = fromState(s, new JobQueue(), {})
    expect(spec).toBeNull()
    expect(error).toBe('No video opened yet.')
  })

  it('VC-057 Submitting before the subtitle is extracted asks to wait a moment', () => {
    const s = opened()
    s.keep.subMode = 'burn'
    s.keep.subs.push({ embedded: true, rel: 0, extId: 0, path: '', name: '' })
    const { spec, error } = fromState(s, new JobQueue(), {})
    expect(spec).toBeNull()
    expect(error).toBe('Subtitles have not been extracted yet; wait a moment before submitting.')
  })

  it('VC-058 An output name clashing with the queue renames; both the name and the note are written on the job', () => {
    const q = new JobQueue()
    const s = opened()
    s.out.path = 'T:/media/同名.mp4'
    const first = fromState(s, q, {})
    q.enqueue(first.spec!)
    const second = fromState(s, q, {})
    expect(second.spec!.outPath).toBe('T:/media/同名_2.mp4')
    expect(second.spec!.note).toBe('Output name clashed with one already queued, renamed to 同名_2.mp4')
    // The last argument follows the rename
    expect(second.spec!.args[second.spec!.args.length - 1]).toBe('T:/media/同名_2.mp4')
  })

  it('VC-059 Batch: video and audio are re-picked per target; an unmatched subtitle is written into the note', () => {
    const cfg = opened()
    cfg.keep.subs.push({ embedded: true, rel: 0, extId: 0, path: '', name: '简体中文' })
    cfg.probe = probe([
      st(0, 0, 'video', 'hevc', { w: 3840, h: 2160 }),
      st(1, 0, 'audio', 'aac', { lang: 'chi', isDefault: true }),
      st(3, 0, 'subtitle', 'subrip', { lang: 'chi', title: '简体中文' })
    ])
    const target = probe([
      st(0, 0, 'video', 'h264', { w: 1920, h: 1080 }),
      st(1, 0, 'audio', 'aac', { lang: 'eng' }),
      st(2, 1, 'video', 'mjpeg', { attachedPic: true, w: 200, h: 200 })
    ])
    const { state, notes } = forTarget(cfg, target, new JobQueue())
    expect(state.keep.videoRel).toBe(0)
    expect(state.keep.audioRels).toEqual([0])
    expect(state.keep.subs).toEqual([])
    expect(notes).toContain('No subtitle track matching "简体中文" was found; this file carries no subtitles')
  })

  it('VC-060 A batch target without even a main video track writes this into the note', () => {
    const cfg = opened()
    const target = probe([st(1, 0, 'audio', 'aac', { lang: 'chi' })])
    const { state, notes } = forTarget(cfg, target, new JobQueue())
    expect(state.keep.videoRel).toBeNull()
    expect(notes).toContain('No main video stream')
  })

  it('VC-061 A clashing output goes to _3; an unclaimed name stays put', () => {
    expect(uniquePath('T:/a.mp4', ['T:/a.mp4', 'T:/A_2.mp4'])).toBe('T:/a_3.mp4')
    expect(uniquePath('T:/b.mp4', ['T:/a.mp4'])).toBe('T:/b.mp4')
  })
})
