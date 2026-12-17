/**
 * The one and only copy of the parameter explanations.
 *
 * Every entry has exactly two sentences: `what` says what it does, `cost` says what it costs
 * (how much slower, how much bigger, when it stops taking effect). The hover card is the
 * "collapses when you leave" kind — readers have no time to page through, so under-say rather
 * mis-say: every "when it stops taking effect" claim is grounded in command.ts's build() and
 * checks(), never in memory.
 *
 * Keys follow the field they annotate on screen; two fields are both called "Audio" (the stream
 * picker and the output panel), so their titles carry a parenthesis to say which one is being
 * explained — otherwise readers cannot tell whose story they are reading.
 */

export type DemoName = 'crf' | 'faststart' | 'pixfmt'

export interface HelpEntry {
  /** Card title: whatever this field reads as on screen goes here */
  title: string
  /** What it does */
  what: string
  /** What it costs */
  cost: string
  /** Only the spots words cannot convey get a small animation */
  demo?: DemoName
}

export type HelpKey =
  | 'video'
  | 'audio'
  | 'sub'
  | 'submode'
  | 'scale'
  | 'pad'
  | 'fps'
  | 'trim'
  | 'eq'
  | 'vol'
  | 'loud'
  | 'text'
  | 'container'
  | 'vcodec'
  | 'crf'
  | 'acodec'
  | 'faststart'
  | 'pixfmt'
  | 'extra'
  | 'outpath'

/**
 * Codec options and their "when to pick it" suffix (one list for video, one for audio): every dropdown
 * item carries it, and the selected item shows it in the box. Order is the order on screen; note only
 * says when to pick it — the whole field's role lives in HELP.vcodec / HELP.acodec.
 */
export const VCODECS: Array<{ v: string; note: string }> = [
  { v: 'libx264', note: 'CPU encoding, best compatibility' },
  { v: 'libx265', note: '20-30% smaller at the same quality, several times slower' },
  { v: 'copy', note: 'Copies the stream without re-encoding; no video processing takes effect' },
  { v: 'h264_nvenc', note: 'GPU encoding, much faster, slightly larger at the same quality' },
  { v: 'hevc_nvenc', note: 'GPU and leaner, but a bit larger than x265' },
  { v: 'libsvtav1', note: 'Smallest files, slow; player support depends on the device' }
]

/** Audio codecs follow the same suffixing scheme as video codecs */
export const ACODECS: Array<{ v: string; note: string }> = [
  { v: 'aac', note: 'Best compatibility; web and phones all accept it' },
  { v: 'libopus', note: 'Leaner at the same bitrate; older devices and mp4 do not fully accept it' },
  { v: 'copy', note: 'Copies the stream without re-encoding; volume and loudness both do nothing' },
  { v: 'ac3', note: 'Dolby 5.1; home theaters and old disc players accept it' },
  { v: 'eac3', note: 'Dolby Plus; leaner than ac3; fewer devices accept it' }
]

export const HELP: Record<HelpKey, HelpEntry> = {
  video: {
    title: 'Video (which track to keep)',
    what: 'Keep exactly one video track, chosen by relative index within its type (v:0, v:1), not by ffmpeg\'s global stream number; picking "No video" emits -vn.',
    cost: 'Picking the wrong track transcodes a static cover as the feature (the one tagged "(cover)" is a picture, not a film); with no video kept, scaling and padding have nothing to act on.'
  },
  audio: {
    title: 'Audio (which tracks to keep)',
    what: 'Audio can keep several tracks: each tick adds one `-map 0:a:N`, in tick order; ticking none emits `-an`.',
    cost: 'Each extra track is another copy of the audio; 192k aac runs about 85 MB per hour. Opening a file pre-selects the track marked default in the source; language tags will not choose for you.'
  },
  sub: {
    title: 'Subtitles (which tracks to keep)',
    what: 'Pick the subtitle tracks to carry into the output: embedded ones use the relative index within the type (s:0, s:1); external subtitles count a separate input index by order of `-i` appearance (ext:0).',
    cost: 'Bitmap subtitles (hdmv_pgs, dvd_subtitle) can neither convert to text nor burn into the picture: copy only, and only mkv can hold them.'
  },
  submode: {
    title: 'Subtitle mode',
    what: 'Soft subtitles mux the tracks into the container, where players can toggle them and switch languages; burning writes the glyphs into the pixels, permanent from then on.',
    cost: 'Burn-in requires re-encoding the video and first extracting the embedded track to a temp srt (the subtitles filter reads files, not streams); soft subtitles in mp4 only go through mov_text, which some TVs and boxes do not accept.'
  },
  scale: {
    title: 'Scale',
    what: 'When on, pick one of two levels: 1080p or 2160p. Height is the level; width follows the source aspect ratio rounded to even (4K down to 1080p gives 1920x1080).',
    cost: 'Stepping down requires re-encoding, so the video codec cannot be "copy"; 4K to 1080p is the slowest step of the whole command. The level above the source is greyed out - upscaling only gets blurrier and bigger.'
  },
  pad: {
    title: 'Pad',
    what: 'Fit the picture onto a given canvas (landscape into portrait, say); the picture itself is not scaled, the difference is black bars.',
    cost: 'Padding is a filter: turning it on forces re-encoding; a canvas smaller than the source makes ffmpeg error out directly; black bars cost almost no bitrate, but once the resolution changes, size and time change with it.'
  },
  fps: {
    title: 'Frame rate',
    what: 'Use the fps filter to set the frame rate: lower to higher duplicates frames, higher to lower discards some; the picture content itself does not change.',
    cost: 'Changing frame rate requires re-encoding; 30 to 60 adds no clarity, it only spreads the same motion over more frames, and size and time both grow; dropping frames can show as stutter.'
  },
  trim: {
    title: 'Trim',
    what: 'Take only the segment between start and end. "Fast seek" puts `-ss` before `-i` and jumps by keyframes; off puts it after and decodes frame by frame to that point.',
    cost: 'Precise trimming must decode everything before the start point - on long videos the gap can be tens of times; the seconds fast seek overshoots cannot be recovered.'
  },
  eq: {
    title: 'Color',
    what: 'Brightness, contrast, saturation as three numbers through the eq filter; 1 is the untouched level.',
    cost: 'Color adjustment requires re-encoding; lifting brightness amplifies noise and banding together; darkening loses shadow detail.'
  },
  vol: {
    title: 'Volume',
    what: 'Push or pull the whole volume by a multiplier; 1 is unchanged, 1.5x is about +3.5 dB.',
    cost: 'Requires audio re-encoding and conflicts with audio codec "copy" (the checks area reports an error); pushing up risks clipping; to even out loudness, use loudness normalization.'
  },
  loud: {
    title: 'Loudness normalize',
    what: 'loudnorm pulls the whole piece to the -16 LUFS target loudness, also limiting true peak to -1.5 dB.',
    cost: 'The UI runs the single-pass algorithm, so instantaneous peaks land imprecisely; precision needs two passes; with manual volume both on, normalization overrides the multiplier; audio re-encoding is also required.'
  },
  text: {
    title: 'Text watermark',
    what: 'drawtext stamps one line of text into the picture; font size and one of four corner positions are selectable; the color is white at 85% opacity.',
    cost: 'Once baked into pixels it can never be removed, and re-encoding is mandatory; the font is hard-coded to Microsoft YaHei, and colons and single quotes in the text must be escaped; with that font missing, ffmpeg errors out directly.'
  },
  container: {
    title: 'Container',
    what: 'Decides the muxing format, and the output name\'s extension - ffmpeg picks the container by extension.',
    cost: 'Switching containers leaves picture quality untouched and changes only compatibility and what fits: bitmap subtitles only fit in mkv, and mp4 soft subtitles only go through mov_text.'
  },
  vcodec: {
    title: 'Video codec',
    what: 'Which encoder the picture uses: libx264 and libx265 run on CPU with the best compatibility; the nvenc ones run on the GPU and are much faster; copy does no encoding and moves the original stream over.',
    cost: 'With copy, every video filter and quality level is inert (the checks area reports an error); x265 saves roughly 20-30% versus x264 but runs several times slower; GPU encoding is slightly larger at the same quality.'
  },
  crf: {
    title: 'Quality / speed',
    what: 'CRF is the bar for "good enough, stop here": smaller is finer, larger is leaner; preset is how much time you are willing to spend hunting for a leaner encode.',
    cost: 'Each CRF step down grows the file roughly 12-15%; moving preset from fast to slow saves only a few percent but doubles the time.',
    demo: 'crf'
  },
  acodec: {
    title: 'Audio (codec and bitrate)',
    what: 'Audio encoder and bitrate: aac has the best compatibility, libopus is leaner at the same bitrate, copy moves the stream without re-encoding.',
    cost: 'With copy the bitrate field is never emitted (`-b:a` only when re-encoding), and the volume/loudness filters conflict with it too; opus inside mp4 is not accepted by some players.'
  },
  faststart: {
    title: 'faststart',
    what: 'Moves the mp4 index (the moov atom) from the file tail to the head, so cloud drives and web pages can play while downloading without waiting for the whole file.',
    cost: 'The file passes one more time, so wrap-up slows and temporary disk is used; this flag is only emitted when the container is mp4 and the picture is re-encoded - with mkv or "copy" it does nothing.',
    demo: 'faststart'
  },
  pixfmt: {
    title: 'yuv420p',
    what: 'Folds the picture into 4:2:0 8-bit storage: luma keeps every sample, chroma keeps one in two horizontally. Web, phones and TV boxes generally accept only this level.',
    cost: 'Chroma detail halves, and a 10-bit source is squeezed back to 8-bit; only emitted when a video is kept and re-encoded - with video codec "copy" it does nothing.',
    demo: 'pixfmt'
  },
  extra: {
    title: 'Extra arguments',
    what: 'Appended verbatim to the end of the command, before the output path, for the settings the UI does not offer.',
    cost: 'It splits on whitespace, so arguments containing spaces or quotes break apart; where it duplicates a UI setting it wins, and the checks area cannot see what it got wrong.'
  },
  outpath: {
    title: 'Output to',
    what: 'Where the product lands and what it is called. Until you type it by hand it follows the source directory, copies the stem, and writes the scale level and container into the name (e.g. source_1080p.mkv).',
    cost: 'Once hand-typed, the stem is never overwritten again, but the extension still follows the container; a name that collides with one already queued steps aside automatically to `_2`, `_3`.'
  }
}
