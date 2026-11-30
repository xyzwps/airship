import { describe, expect, it } from 'vitest'
import { build, checks, display, swapExt, syncOutPath, type Fix, type Note } from '../command'
import { createState, type AppState, type ProbeInfo, type StreamInfo, type SubRef } from '../state'

/**
 * Ported from the Avalonia edition's Logic/SelfTest.cs: the [5] command-building and
 * [9] bitmap-subtitle/cover-stream groups of pure-logic cases.
 * Situations the real media lacks (Blu-ray PGS, cover streams) are synthesized as stream
 * info, exactly as the original did.
 */

function st(
  idx: number,
  rel: number,
  type: string,
  codec: string,
  lang = '',
  def = false,
  pic = false,
  w = 0,
  h = 0,
  title = ''
): StreamInfo {
  return {
    index: idx,
    rel,
    type,
    lang,
    codec,
    w,
    h,
    fps: 0,
    channels: 0,
    sampleRate: 0,
    bitrate: 0,
    isDefault: def,
    forced: false,
    attachedPic: pic,
    title
  }
}

function demoProbe(): ProbeInfo {
  return {
    path: 'T:/4k_demo.mp4',
    name: '4k_demo.mp4',
    dir: 'T:',
    size: 1 << 20,
    duration: 4,
    durationText: '00:00:04',
    bitrate: 0,
    format: 'mov,mp4',
    streams: [
      st(0, 0, 'video', 'hevc', 'und', true, false, 3840, 2160),
      st(1, 0, 'audio', 'aac', 'chi', true),
      st(2, 1, 'audio', 'aac', 'eng')
    ]
  }
}

function withProbe(probe: ProbeInfo): AppState {
  const s = createState()
  s.probe = probe
  return s
}

function findFix(notes: Note[], level: Note['level'], fragment: string): Note | undefined {
  return notes.find((x) => x.level === level && x.msg.includes(fragment))
}

function applyFix(s: AppState, fix: Fix): void {
  // The same set as the one-click fix in the UI: after the change, syncOutPath tidies the output name — the rule is not re-copied here
  const containerBefore = s.out.container
  switch (fix.kind) {
    case 'vcodec':
      s.out.vcodec = fix.value
      break
    case 'acodec':
      s.out.acodec = fix.value
      break
    case 'scale-level':
      if (fix.value === 0) s.scale.on = false
      else {
        s.scale.on = true
        s.scale.p = fix.value
      }
      break
    case 'container':
      s.out.container = fix.value
      break
    case 'submode-soft':
      s.keep.subMode = 'soft'
      break
    case 'out-ext':
      s.out.path = swapExt(s.out.path, s.out.container)
      break
    case 'out-rename':
      break
  }
  syncOutPath(s, containerBefore)
}

describe('[5] Command building', () => {
  it('Stream picking / scaling / pixel format / output path', () => {
    const s = withProbe(demoProbe())
    s.keep.videoRel = 0
    s.keep.audioRels.push(0)
    s.scale.on = true
    s.scale.p = 1080
    s.out.path = 'T:/_selftest.mp4'

    const args = build(s)
    const cmd = display(args)

    expect(cmd).toContain('-map 0:v:0')
    // Relative indexes within the stream type, not ffmpeg's global stream numbers
    expect(cmd).toContain('-map 0:a:0')
    expect(cmd).toContain('-vf scale=-2:1080')
    expect(cmd).toContain('-pix_fmt yuv420p')
    expect(args[args.length - 1]).toBe(s.out.path)
  })

  it('VC-062 Copied stream + filters → error; the one-click fix switches back to x264', () => {
    const s = withProbe(demoProbe())
    s.keep.videoRel = 0
    s.keep.audioRels.push(0)
    s.scale.on = true
    s.scale.p = 1080
    s.out.path = 'T:/_selftest.mp4'
    s.out.vcodec = 'copy'

    const notes = checks(s, null)
    const note = findFix(notes, 'error', 'video codec cannot be')
    expect(note).toBeTruthy()
    expect(note!.fix).toBeTruthy()
    applyFix(s, note!.fix!)
    expect(s.out.vcodec).toBe('libx264')
  })

  it('Pad smaller than the source / upscaling / output same as source', () => {
    const s = withProbe(demoProbe())
    s.keep.videoRel = 0
    s.out.path = 'T:/_selftest.mp4'

    s.pad.on = true
    s.pad.w = 1080
    s.pad.h = 1920
    expect(findFix(checks(s, null), 'error', 'Padded dimensions')).toBeTruthy()
    s.pad.on = false

    // Upscaling is not selectable in the UI (levels above the source are skipped); when batch-applied to a small source the checks area catches it
    const small = withProbe({
      ...demoProbe(),
      streams: [st(0, 0, 'video', 'hevc', 'und', true, false, 854, 480)]
    })
    small.keep.videoRel = 0
    small.out.path = 'T:/_selftest.mp4'
    small.scale.on = true
    small.scale.p = 1080
    const up = findFix(checks(small, null), 'warn', 'exceeds source height')
    expect(up?.msg).toBe('Target height 1080 exceeds source height 480; upscaling only gets blurrier and bigger.')
    applyFix(small, up!.fix!)
    expect(small.scale.on).toBe(false)

    s.out.path = s.probe!.path
    expect(findFix(checks(s, null), 'error', 'destroy the source')).toBeTruthy()
  })
})

describe('[9] Bitmap subtitles and cover streams (Blu-ray REMUX emulation)', () => {
  function pgsProbe(): ProbeInfo {
    return {
      path: 'D:/x/captain.mkv',
      name: 'captain.mkv',
      dir: 'D:/x',
      size: 1 << 30,
      duration: 100,
      durationText: '00:01:40',
      bitrate: 0,
      format: 'matroska',
      streams: [
        st(0, 0, 'video', 'hevc', 'eng', true, false, 3840, 2160),
        st(1, 0, 'audio', 'truehd', 'eng', true),
        st(5, 0, 'subtitle', 'hdmv_pgs_subtitle', 'chi', true),
        st(6, 1, 'subtitle', 'subrip', 'chi'),
        st(7, 1, 'video', 'mjpeg', '', false, true, 254, 254)
      ]
    }
  }

  it('A cover stream is not the main feature; PGS is recognized as a bitmap subtitle', () => {
    const pgs = pgsProbe()
    expect(pgs.streams.filter((x) => x.type === 'video' && !x.attachedPic).length).toBe(1)
    expect(pgs.streams[2]!.codec).toBe('hdmv_pgs_subtitle')
  })

  it('Bitmap subtitle + mp4 → error; the one-click fix switches to mkv and the path follows', () => {
    const s = withProbe(pgsProbe())
    s.keep.videoRel = 0
    s.keep.audioRels.push(0)
    s.keep.subs.push({ embedded: true, rel: 0, extId: 0, path: '', name: '' })
    s.out.path = 'D:/x/captain_1080p.mp4'

    const note = findFix(checks(s, null), 'error', 'bitmap subtitle')
    expect(note).toBeTruthy()
    applyFix(s, note!.fix!)
    expect(s.out.container).toBe('mkv')
    expect(s.out.path.endsWith('.mkv')).toBe(true)

    const args = build(s)
    const i = args.indexOf('-c:s')
    expect(i).toBeGreaterThanOrEqual(0)
    expect(args[i + 1]).toBe('copy')
  })

  it('VC-013 Mixed tracks: bitmap track copied, text track to srt, specified per track', () => {
    const s = withProbe(pgsProbe())
    s.keep.videoRel = 0
    s.keep.audioRels.push(0)
    s.keep.subs.push({ embedded: true, rel: 0, extId: 0, path: '', name: '' })
    s.keep.subs.push({ embedded: true, rel: 1, extId: 0, path: '', name: '' })
    s.out.container = 'mkv'
    s.out.path = 'D:/x/captain.mkv'

    const args = build(s)
    const i0 = args.indexOf('-c:s:0')
    const i1 = args.indexOf('-c:s:1')
    expect(i0).toBeGreaterThanOrEqual(0)
    expect(args[i0 + 1]).toBe('copy')
    expect(i1).toBeGreaterThanOrEqual(0)
    expect(args[i1 + 1]).toBe('srt')
  })

  it('Burning a bitmap subtitle → error; pure text subtitles use mov_text on mp4', () => {
    const s = withProbe(pgsProbe())
    s.keep.videoRel = 0
    s.keep.audioRels.push(0)
    s.keep.subs.push({ embedded: true, rel: 0, extId: 0, path: '', name: '' })
    s.keep.subMode = 'burn'
    s.out.path = 'D:/x/captain.mp4'
    expect(findFix(checks(s, null), 'error', 'cannot be burned in')).toBeTruthy()

    s.keep.subMode = 'soft'
    s.keep.subs = [{ embedded: true, rel: 1, extId: 0, path: '', name: '' }]
    s.out.container = 'mp4'
    const args = build(s)
    expect(args).toContain('mov_text')
    expect(findFix(checks(s, null), 'error', 'bitmap subtitle')).toBeFalsy()
  })
})

describe('Subtitle references and placeholders', () => {
  it('An embedded burn-in subtitle that is not extracted yet leaves a placeholder in the command', () => {
    const s = withProbe(demoProbe())
    s.keep.videoRel = 0
    s.keep.subMode = 'burn'
    s.keep.subs.push({ embedded: true, rel: 0, extId: 0, path: '', name: '' } as SubRef)
    s.out.path = 'T:/o.mp4'
    const args = build(s)
    expect(args.some((a) => a.includes('@EXTRACT@0'))).toBe(true)
  })

  it('Once extracted the real path is used; no placeholder remains', () => {
    const s = withProbe(demoProbe())
    s.keep.videoRel = 0
    s.keep.subMode = 'burn'
    s.keep.subs.push({ embedded: true, rel: 0, extId: 0, path: '', name: '' })
    s.extracted['s0'] = 'T:/tmp/sub.srt'
    s.out.path = 'T:/o.mp4'
    const args = build(s)
    expect(args.some((a) => a.includes('@EXTRACT@'))).toBe(false)
    expect(args.some((a) => a.includes('subtitles=filename='))).toBe(true)
  })
})

describe('The output name always follows the container', () => {
  it('VC-074 The extension follows the container: stem untouched, appended when missing, a bare directory left alone', () => {
    expect(swapExt('T:/media/片源.mp4', 'mkv')).toBe('T:/media/片源.mkv')
    expect(swapExt('T:\\media\\片源', 'mp4')).toBe('T:\\media\\片源.mp4')
    expect(swapExt('T:/media/a.b.c.mkv', 'mp4')).toBe('T:/media/a.b.c.mp4')
    expect(swapExt('T:/media/', 'mp4')).toBe('T:/media/')
    expect(swapExt('', 'mp4')).toBe('')

    // A hand-typed stem is kept; only the extension swaps
    const touched = withProbe(demoProbe())
    touched.out.path = 'T:/media/我起的名字.mp4'
    touched.out.pathTouched = true
    touched.out.container = 'mkv'
    syncOutPath(touched, 'mp4')
    expect(touched.out.path).toBe('T:/media/我起的名字.mkv')

    // Not hand-typed → recompute the whole thing from the current configuration
    const auto = withProbe(demoProbe())
    auto.out.container = 'mkv'
    syncOutPath(auto, 'mp4')
    expect(auto.out.path).toBe('T:/4k_demo.mkv')

    // Hand-typed, and this change is not a container swap → not one character moves
    const kept = withProbe(demoProbe())
    kept.out.path = 'T:/media/我起的名字.avi'
    kept.out.pathTouched = true
    kept.scale.on = true
    kept.scale.p = 1080
    syncOutPath(kept, 'mp4')
    expect(kept.out.path).toBe('T:/media/我起的名字.avi')
  })

  it('VC-075 Hand-typed extension clashes with the container: a warn spells out which product you get, with a one-click container extension', () => {
    const s = withProbe(demoProbe())
    s.keep.videoRel = 0
    s.out.path = 'T:/片源.avi'
    s.out.pathTouched = true

    const note = findFix(checks(s, null), 'warn', 'ends in .avi')
    expect(note?.msg).toBe('Output name ends in .avi but the container is mp4: ffmpeg picks the container by extension, so the product will be .avi.')
    expect(note?.fixLabel).toBe('Change to .mp4')
    applyFix(s, note!.fix!)
    expect(s.out.path).toBe('T:/片源.mp4')
    expect(findFix(checks(s, null), 'warn', 'ends in')).toBeFalsy()

    // No extension at all → the message says "append"
    s.out.path = 'T:/片源'
    expect(findFix(checks(s, null), 'warn', 'has no extension')?.fixLabel).toBe('Append .mp4')
  })
})
