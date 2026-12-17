/**
 * vcp state model, field-for-field mirroring the Avalonia version's Logic/State.cs.
 * Names kept as-is (Rel/SubMode/Faststart…) so the 84 selftest cases stay comparable.
 */

export interface StreamInfo {
  index: number
  /** Relative index within the same type; the command's 0:v:0 / 0:a:1 use this */
  rel: number
  type: 'video' | 'audio' | 'subtitle' | 'data' | string
  lang: string
  codec: string
  w: number
  h: number
  fps: number
  channels: number
  sampleRate: number
  bitrate: number
  isDefault: boolean
  forced: boolean
  attachedPic: boolean
  title: string
}

const TEXT_SUB_CODECS = new Set([
  'subrip',
  'ass',
  'ssa',
  'webvtt',
  'text',
  'mov_text',
  'subviewer',
  'subviewer1',
  'microdvd'
])

/** Bitmap subtitle: ffmpeg only converts "text→text" and "bitmap→bitmap"; such tracks can only be copied — neither converted nor burned in */
export function isBitmapSub(s: StreamInfo): boolean {
  return s.type === 'subtitle' && !TEXT_SUB_CODECS.has(s.codec.toLowerCase())
}

/** A cover image inside mkv is reported as a video stream; it is not the main feature */
export function isCover(s: StreamInfo): boolean {
  return s.type === 'video' && s.attachedPic
}

export interface ProbeInfo {
  path: string
  name: string
  dir: string
  size: number
  duration: number
  durationText: string
  bitrate: number
  format: string
  streams: StreamInfo[]
}

export interface SubRef {
  embedded: boolean
  /** Relative index of an embedded subtitle */
  rel: number
  /** Number of an external subtitle */
  extId: number
  path: string
  /** The name the track carries itself: title tag / language / file name */
  name: string
}

export function subKey(s: SubRef): string {
  return s.embedded ? `s${s.rel}` : `e${s.extId}`
}

/** Name for humans in the UI: track title → language → file name → Untitled */
export function subTitle(s: SubRef): string {
  if (s.name.length > 0) return s.name
  if (!s.embedded && s.path.length > 0) return s.path.split(/[\\/]/).pop() ?? s.path
  return 'Untitled'
}

/** How the command refers to it, for matching against the ffmpeg line at the bottom */
export function subMap(s: SubRef): string {
  return s.embedded ? `s:${s.rel}` : `in:${s.extId}`
}

/** Scaling offers exactly two levels */
export type ScaleLevel = 1080 | 2160

/** In the one-click fixes, 0 means "turn scaling off" */
export type ScaleChoice = 0 | ScaleLevel

export interface ScaleProc {
  on: boolean
  p: ScaleLevel
}
export interface FpsProc {
  on: boolean
  v: number
}
export interface TrimProc {
  on: boolean
  ss: string
  to: string
  fast: boolean
}
export interface EqProc {
  on: boolean
  b: number
  c: number
  s: number
}
export interface VolProc {
  on: boolean
  v: number
}
export interface LoudProc {
  on: boolean
}
export interface TextProc {
  on: boolean
  t: string
  size: number
  pos: string
}
export interface PadProc {
  on: boolean
  w: number
  h: number
}

export interface KeepState {
  videoRel: number | null
  audioRels: number[]
  subs: SubRef[]
  /** soft | burn */
  subMode: 'soft' | 'burn'
}

export interface OutState {
  container: string
  vcodec: string
  crf: string
  preset: string
  acodec: string
  abitrate: string
  extra: string
  path: string
  faststart: boolean
  pixFmt: boolean
  pathTouched: boolean
}

export interface AppState {
  probe: ProbeInfo | null
  extSubs: SubRef[]
  /** Temp files of extracted embedded subtitles */
  extracted: Record<string, string>
  keep: KeepState
  out: OutState
  scale: ScaleProc
  fps: FpsProc
  trim: TrimProc
  eq: EqProc
  vol: VolProc
  loud: LoudProc
  text: TextProc
  pad: PadProc
}

export function createState(): AppState {
  return {
    probe: null,
    extSubs: [],
    extracted: {},
    keep: { videoRel: null, audioRels: [], subs: [], subMode: 'soft' },
    out: {
      container: 'mp4',
      vcodec: 'libx264',
      crf: '20',
      preset: 'medium',
      acodec: 'aac',
      abitrate: '192k',
      extra: '',
      path: '',
      faststart: true,
      pixFmt: true,
      pathTouched: false
    },
    scale: { on: false, p: 1080 },
    fps: { on: false, v: 30 },
    trim: { on: false, ss: '', to: '', fast: true },
    eq: { on: false, b: 0, c: 1, s: 1 },
    vol: { on: false, v: 1.5 },
    loud: { on: false },
    text: { on: false, t: 'Watermark', size: 32, pos: 'Bottom right' },
    pad: { on: false, w: 1080, h: 1920 }
  }
}

export function mainVideo(s: AppState): StreamInfo | null {
  if (!s.probe || s.keep.videoRel === null) return null
  return s.probe.streams.find((x) => x.type === 'video' && x.rel === s.keep.videoRel) ?? null
}

export function anyVideoFilter(s: AppState): boolean {
  return (
    s.scale.on ||
    s.pad.on ||
    s.eq.on ||
    s.text.on ||
    s.fps.on ||
    (s.keep.subs.length > 0 && s.keep.subMode === 'burn')
  )
}

/** For batch submits: swap in a new Probe, re-select streams, copy processing and output settings */
export function cloneState(s: AppState): AppState {
  return {
    ...s,
    probe: s.probe,
    extSubs: [...s.extSubs],
    extracted: { ...s.extracted },
    keep: {
      videoRel: s.keep.videoRel,
      audioRels: [...s.keep.audioRels],
      subs: [...s.keep.subs],
      subMode: s.keep.subMode
    },
    out: { ...s.out },
    scale: { ...s.scale },
    fps: { ...s.fps },
    trim: { ...s.trim },
    eq: { ...s.eq },
    vol: { ...s.vol },
    loud: { ...s.loud },
    text: { ...s.text },
    pad: { ...s.pad }
  }
}

/** Byte count to human-readable size */
export function human(bytes: number): string {
  if (bytes > 1 << 30) return `${(bytes / 1073741824).toFixed(2)} GB`
  if (bytes > 1 << 20) return `${(bytes / 1048576).toFixed(1)} MB`
  return `${Math.round(bytes / 1024)} KB`
}
