import {
  isBitmapSub,
  mainVideo,
  subKey,
  type AppState,
  type ProbeInfo,
  type ScaleChoice,
  type ScaleLevel,
  type SubRef
} from './state'

/**
 * ffmpeg command building, item-by-item against the Avalonia version's Logic/CommandBuilder.cs.
 * Pure functions (checks excepted — it needs the output file's existence, looked up by the caller and passed in),
 * so the original's 84 selftest cases can run as unit tests directly.
 */

const NEEDS_QUOTE = /[\s"'`$]/

/** Path inside a filter graph: forward slashes + escaped colon + wrapped in single quotes */
export function fpath(p: string): string {
  return `'${p.replace(/\\/g, '/').replace(/:/g, '\\:')}'`
}

export function burnSubs(s: AppState): SubRef[] {
  return s.keep.subMode === 'burn' ? s.keep.subs : []
}

function n(v: number): string {
  return String(v)
}

function posXY(p: string): string {
  switch (p) {
    case 'Bottom right':
      return 'x=w-tw-24:y=h-th-24'
    case 'Bottom left':
      return 'x=24:y=h-th-24'
    case 'Top right':
      return 'x=w-tw-24:y=24'
    default:
      return 'x=24:y=24'
  }
}

export function videoFilters(s: AppState): string[] {
  const f: string[] = []
  if (s.scale.on) f.push(`scale=-2:${s.scale.p}`)
  if (s.pad.on) f.push(`pad=${s.pad.w}:${s.pad.h}:(ow-iw)/2:(oh-ih)/2:color=black`)
  if (s.eq.on) f.push(`eq=brightness=${n(s.eq.b)}:contrast=${n(s.eq.c)}:saturation=${n(s.eq.s)}`)
  if (s.text.on)
    f.push(
      `drawtext=text='${s.text.t}':fontfile=${fpath('C:/Windows/Fonts/msyh.ttc')}:fontsize=${s.text.size}:fontcolor=white@0.85:${posXY(s.text.pos)}`
    )
  if (s.fps.on && s.fps.v !== 0) f.push(`fps=fps=${s.fps.v}`)
  return f
}

export function audioFilters(s: AppState): string[] {
  const f: string[] = []
  if (s.vol.on) f.push(`volume=${n(s.vol.v)}`)
  if (s.loud.on) f.push('loudnorm=I=-16:TP=-1.5:LDI=11')
  return f
}

function placeholder(sub: SubRef): string {
  return sub.embedded ? `@EXTRACT@${sub.rel}` : sub.path
}

function extInputIndex(s: AppState, sub: SubRef): number {
  return 1 + s.extSubs.findIndex((e) => subKey(e) === subKey(sub))
}

/** When extract is passed in, use the caller's own temp-subtitle table (a job snapshot keeps its own copy); otherwise use the UI's */
export function build(s: AppState, extract?: Record<string, string>): string[] {
  const extracted = extract ?? s.extracted
  const a: string[] = ['-y']
  const o = s.out
  if (!s.probe) return a

  if (s.trim.on && s.trim.ss.length > 0 && s.trim.fast) {
    a.push('-ss', s.trim.ss)
  }
  a.push('-i', s.probe.path)
  for (const e of s.extSubs) a.push('-i', e.path)
  if (s.trim.on && s.trim.ss.length > 0 && !s.trim.fast) a.push('-ss', s.trim.ss)
  if (s.trim.on && s.trim.to.length > 0) a.push('-to', s.trim.to)

  if (s.keep.videoRel !== null) a.push('-map', `0:v:${s.keep.videoRel}`)
  else a.push('-vn')
  for (const i of s.keep.audioRels) a.push('-map', `0:a:${i}`)
  if (s.keep.audioRels.length === 0) a.push('-an')

  if (s.keep.subs.length > 0 && s.keep.subMode === 'soft') {
    for (const sub of s.keep.subs) {
      a.push('-map', sub.embedded ? `0:s:${sub.rel}` : `${extInputIndex(s, sub)}:s:0`)
    }
  }

  const chain = videoFilters(s)
  for (const sub of burnSubs(s)) {
    const file = sub.embedded ? (extracted[subKey(sub)] ?? placeholder(sub)) : sub.path
    chain.push(`subtitles=filename=${fpath(file)}`)
  }
  if (chain.length > 0) a.push('-vf', chain.join(','))

  const af = audioFilters(s)
  if (af.length > 0 && s.keep.audioRels.length > 0) a.push('-af', af.join(','))

  a.push('-c:v', o.vcodec)
  if (o.vcodec !== 'copy') {
    a.push(o.vcodec.endsWith('nvenc') || o.vcodec.endsWith('qsv') ? '-cq' : '-crf')
    a.push(o.crf)
    a.push('-preset', o.preset)
  }
  a.push('-c:a', o.acodec)
  if (o.acodec !== 'copy' && o.abitrate.length > 0) a.push('-b:a', o.abitrate)

  if (s.keep.subs.length > 0 && s.keep.subMode === 'soft') {
    const codecs = s.keep.subs.map((sub) => subCodec(s, sub))
    const distinct = new Set(codecs)
    if (distinct.size === 1) a.push('-c:s', codecs[0]!)
    // When bitmap and text tracks are mixed in one command, encoders can only be set per track
    else codecs.forEach((c, i) => a.push(`-c:s:${i}`, c))
  }

  if (o.pixFmt && s.keep.videoRel !== null && o.vcodec !== 'copy') a.push('-pix_fmt', 'yuv420p')
  if (o.faststart && o.container === 'mp4' && o.vcodec !== 'copy') a.push('-movflags', '+faststart')
  if (o.extra.trim().length > 0) a.push(...o.extra.trim().split(/\s+/))
  a.push(o.path.length > 0 ? o.path : `out.${o.container}`)
  return a
}

/** An embedded bitmap subtitle: neither convertible to srt/mov_text nor burnable into the picture */
function bitmapSub(s: AppState, sub: SubRef): boolean {
  if (!sub.embedded || !s.probe) return false
  const stream = s.probe.streams.find((x) => x.type === 'subtitle' && x.rel === sub.rel)
  return stream ? isBitmapSub(stream) : false
}

/** Bitmap subtitles can only be copied verbatim; text subtitles convert per container: srt (mkv) or mov_text (mp4) */
function subCodec(s: AppState, sub: SubRef): string {
  if (bitmapSub(s, sub)) return 'copy'
  return s.out.container === 'mkv' ? 'srt' : 'mov_text'
}

export function display(args: string[]): string {
  return (
    'ffmpeg ' +
    args
      .map((x) => (NEEDS_QUOTE.test(x) ? `"${x.replace(/"/g, '\\"')}"` : x))
      .join(' ')
  )
}

export function defaultOutPath(s: AppState): void {
  if (!s.probe) return
  const stem = s.probe.name.replace(/\.[^.]+$/, '')
  // There are exactly two levels; the name carries the chosen level verbatim, no back-computing height from width
  const tag = s.scale.on ? `_${s.scale.p}p` : ''
  s.out.path = `${s.probe.dir}/${stem}${tag}.${s.out.container}`
}

/** Both levels live here; the UI lists from this one copy, never re-transcribed elsewhere */
export const SCALE_LEVELS = [1080, 2160] as const

/** Source height decides which levels are usable: the one above the source would upscale */
export function usableLevels(srcH: number): ScaleLevel[] {
  return SCALE_LEVELS.filter((p) => p <= srcH)
}

/** The selected and the greyed-out keys speak the same reason, so it is written in this one place */
export function levelReason(p: ScaleLevel, probe: ProbeInfo | null, srcH: number): string {
  if (!probe) return `${p}p: no video opened yet, source height unknown`
  if (srcH === 0) return `${p}p: no video kept, scaling has nothing to act on`
  if (p > srcH) return `${p}p exceeds source height ${srcH}; that is upscaling, not selectable`
  return `Scale to ${p}p (source height ${srcH})`
}

/** When both levels sit above the source it is not "one greyed level" but the whole row unusable; that sentence goes on the switch */
export function scaleSwitchReason(probe: ProbeInfo | null, srcH: number): string {
  if (!probe) return 'No video opened yet; scaling has nothing to act on'
  if (srcH === 0) return 'No video kept; scaling has nothing to act on'
  return `Source height ${srcH}: both 1080p and 2160p would upscale, not selectable`
}

/**
 * The extension always follows the container; not one character of the stem moves.
 * ffmpeg picks the container by the output file's extension — if the container changes but the extension does not,
 * the product is the extension's one, i.e. the name lies.
 * No trailing dot (or a leading one) counts as no extension: append one; a path ending in a separator (a directory) is returned as-is.
 */
export function swapExt(path: string, container: string): string {
  if (path.length === 0) return path
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  const dir = slash >= 0 ? path.slice(0, slash + 1) : ''
  const base = slash >= 0 ? path.slice(slash + 1) : path
  if (base.length === 0) return path
  const dot = base.lastIndexOf('.')
  return `${dir}${dot > 0 ? base.slice(0, dot) : base}.${container}`
}

/** Extension at the tail of the output name, lowercased; empty string when there is none */
function outExt(path: string): string {
  const base = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

/**
 * Tidy the output name after every UI change; the rule is written once here (both the UI's mut and the one-click fixes go through it):
 *   - The user never touched "Output to" by hand: recompute the whole path from current settings (scale tag and container extension are in the name)
 *   - Hand-typed: the stem is never overwritten again, but the extension follows when the container changes
 * containerBefore is the container before this change, used to recognize "is this change a container switch".
 */
export function syncOutPath(s: AppState, containerBefore: string): void {
  if (!s.out.pathTouched) defaultOutPath(s)
  else if (s.out.container !== containerBefore) s.out.path = swapExt(s.out.path, s.out.container)
}

/* ---------- Checks ---------- */

export type Fix =
  | { kind: 'vcodec'; value: string }
  | { kind: 'acodec'; value: string }
  | { kind: 'scale-level'; value: ScaleChoice }
  | { kind: 'container'; value: string }
  | { kind: 'submode-soft' }
  | { kind: 'out-rename' }
  | { kind: 'out-ext' }

export interface Note {
  level: 'error' | 'warn' | 'info'
  msg: string
  fixLabel?: string
  fix?: Fix
}

export interface OutStat {
  size: number
}

export function checks(s: AppState, outStat: OutStat | null): Note[] {
  const v: Note[] = []
  const o = s.out
  if (!s.probe) {
    v.push({ level: 'error', msg: 'No video has been opened yet.' })
    return v
  }

  const vf = videoFilters(s)
  const burn = burnSubs(s)
  const main = mainVideo(s)

  if (s.keep.videoRel === null && s.keep.audioRels.length === 0)
    v.push({ level: 'error', msg: 'No stream is kept; the output would be an empty file.' })

  if (o.vcodec === 'copy' && (vf.length > 0 || burn.length > 0))
    v.push({
      level: 'error',
      msg: `The video goes through ${vf.length + burn.length} processing steps; video codec cannot be "copy", or all these effects are lost.`,
      fixLabel: 'Use x264',
      fix: { kind: 'vcodec', value: 'libx264' }
    })

  if (main && s.scale.on && s.scale.p > main.h)
    v.push({
      level: 'warn',
      msg: `Target height ${s.scale.p} exceeds source height ${main.h}; upscaling only gets blurrier and bigger.`,
      fixLabel: 'Turn off scaling',
      fix: { kind: 'scale-level', value: 0 }
    })

  if (main && s.pad.on && (s.pad.w < main.w || s.pad.h < main.h))
    v.push({
      level: 'error',
      msg: `Pad canvas ${s.pad.w}×${s.pad.h} is smaller than the source ${main.w}×${main.h}; ffmpeg will report “Padded dimensions cannot be smaller than input dimensions”.`
    })

  if (o.acodec === 'copy' && audioFilters(s).length > 0)
    v.push({
      level: 'error',
      msg: 'Volume/loudness filters require re-encoding the audio; the audio is currently set to copy.',
      fixLabel: 'Use aac',
      fix: { kind: 'acodec', value: 'aac' }
    })

  if (s.vol.on && s.loud.on)
    v.push({ level: 'warn', msg: 'Volume and loudness normalization are both on; normalization will override the manual multiplier.' })

  if (
    s.trim.on &&
    s.trim.to.length > 0 &&
    s.trim.ss.length > 0 &&
    s.trim.to.localeCompare(s.trim.ss) <= 0
  )
    v.push({ level: 'error', msg: 'End time is earlier than the start time.' })

  if (s.keep.subs.length > 0 && s.keep.subMode === 'soft' && o.container === 'mp4')
    v.push({
      level: 'info',
      msg: 'MP4 soft subtitles use mov_text; some TVs/boxes do not accept it; mkv is the safe choice.',
      fixLabel: 'Switch to mkv',
      fix: { kind: 'container', value: 'mkv' }
    })

  const softBitmap =
    s.keep.subMode === 'soft' ? s.keep.subs.filter((sub) => bitmapSub(s, sub)) : []
  if (softBitmap.length > 0 && o.container !== 'mkv')
    v.push({
      level: 'error',
      msg: `s:${softBitmap.map((b) => b.rel).join(', s:')} is a Blu-ray bitmap subtitle; mp4 cannot hold it (mov_text accepts text subtitles only), and running will report “Subtitle encoding currently only possible from text to text or bitmap to bitmap”.`,
      fixLabel: 'Switch to mkv, copy bitmap subs',
      fix: { kind: 'container', value: 'mkv' }
    })

  const burnBitmap = burn.filter((sub) => bitmapSub(s, sub))
  if (burnBitmap.length > 0)
    v.push({
      level: 'error',
      msg: 'Bitmap subtitles cannot be burned in: the subtitles filter only reads text subtitles and cannot extract an srt.',
      fixLabel: 'Use soft subtitles',
      fix: { kind: 'submode-soft' }
    })

  if (burn.some((b) => b.embedded && !(subKey(b) in s.extracted)))
    v.push({
      level: 'info',
      msg: 'Burning embedded subtitles: when selected they are extracted to a temp srt first, because the subtitles filter reads files, not streams.'
    })

  if (o.path.length === 0) v.push({ level: 'error', msg: 'No output path given.' })
  else if (o.path.replace(/\\/g, '/').toLowerCase() === s.probe.path.toLowerCase())
    v.push({ level: 'error', msg: 'Output path is the same as the source file; it would destroy the source.' })
  else if (outStat)
    v.push({
      level: 'warn',
      msg: `Output file already exists (${(outStat.size / 1048576).toFixed(1)} MB); running will overwrite it directly.`,
      fixLabel: 'Save under a new name',
      fix: { kind: 'out-rename' }
    })

  if (o.path.length > 0) {
    const ext = outExt(o.path)
    if (ext !== o.container.toLowerCase())
      v.push({
        level: 'warn',
        msg: ext
          ? `Output name ends in .${ext} but the container is ${o.container}: ffmpeg picks the container by extension, so the product will be .${ext}.`
          : `Output name has no extension while the container is ${o.container}: ffmpeg picks the container by extension, so the product would have no format.`,
        fixLabel: ext ? `Change to .${o.container}` : `Append .${o.container}`,
        fix: { kind: 'out-ext' }
      })
  }

  if (main && main.w >= 3840 && !s.scale.on && o.vcodec !== 'copy')
    v.push({
      level: 'info',
      msg: 'Source is 4K and scaling is off; CPU encoding will be very slow.',
      fixLabel: 'Downscale to 1080p',
      fix: { kind: 'scale-level', value: 1080 }
    })

  return v
}
