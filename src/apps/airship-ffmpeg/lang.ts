import { t, type Dict, type Lang } from '@airship/sdk'
import { ACODECS, HELP, VCODECS, type HelpEntry, type HelpKey } from './help'

/**
 * vcp's own words: en is the wording the VC book pins verbatim (and the wording the suites assert),
 * zh is its counterpart. The machinery (detection, switcher, persistence) is the SDK's; this file
 * only holds sentences and the translate-at-display table.
 *
 * Two sources of truth for en, deliberately:
 *   - the help-card copy and the codec notes are **generated from help.ts** (VC-085 pins that these
 *     wordings exist exactly once, in help.ts), so the en side can never drift from it;
 *   - everything else is copied verbatim here.
 *
 * Pure modules (command.ts checks/levels, jobs.ts status/notes, state.ts subTitle) keep speaking the
 * English the suites pin verbatim; the UI turns those finished sentences around at display time with
 * speak() / speakJoin() — same rule as Icon Helper.
 */

/** UI wording written by the components themselves */
const EN: Record<string, string> = {
  // header
  'btn.open': 'Open video',
  'btn.opening': 'Probing…',
  'btn.batch': 'Batch apply',
  'top.none': 'No video opened yet',
  'top.streams': '{count} streams',
  'chip.bad': 'ffmpeg unavailable',
  'chip.ok': 'ffmpeg ready',
  // settings view (language / theme / app version)
  'btn.settings': 'Settings',
  'set.title': 'Settings',
  'set.lang': 'Language',
  'set.langHint': 'Which language the interface speaks',
  'set.theme': 'Theme',
  'set.themeHint': 'Light, dark, or follow the system',
  'set.version': 'Version {version}',
  'btn.back': 'Back',
  // stream picker
  'card.streams': 'Streams to keep',
  'streams.hint': 'After opening a video, pick video / audio / subtitle tracks here.',
  'grp.video': 'Video',
  'grp.audio': 'Audio',
  'grp.subs': 'Subtitles',
  'tag.cover': '(cover)',
  'tag.default': '(default)',
  'tag.bitmap': '(bitmap)',
  'stream.noVideo': 'No video',
  'stream.noAudio': 'No audio tracks',
  'btn.extSub': '+ External subtitle',
  'sub.mode': 'Subtitle mode',
  'sub.soft': 'Soft subs (muxed into the container)',
  'sub.burn': 'Burn into video',
  // processing chain (labels reuse the help titles where they read the same; these do not)
  'card.chain': 'Processing chain',
  'eq.bright': 'Bright',
  'eq.contrast': 'Contrast',
  'eq.sat': 'Sat',
  'trim.start': 'Start 00:01:00',
  'trim.end': 'End 00:02:30',
  'trim.fast': 'Fast seek',
  'pos.br': 'Bottom right',
  'pos.bl': 'Bottom left',
  'pos.tr': 'Top right',
  'pos.tl': 'Top left',
  'lbl.options': 'Options',
  'extra.ph': 'Appended verbatim to the end of the command',
  // output
  'card.output': 'Output',
  'lbl.crf': 'CRF',
  'btn.saveAs': 'Save as',
  // checks / command / submit
  'card.checks': 'Checks',
  'checks.none': 'No issues found.',
  'card.command': 'Command',
  'btn.copy': 'Copy command',
  'btn.copied': 'Copied',
  'btn.submit': 'Submit job',
  // queue
  'btn.stopAll': 'Stop all',
  'btn.clear': 'Clear finished',
  'queue.empty': 'The queue is empty.',
  'btn.stop': 'Stop',
  'btn.remove': 'Remove',
  // dialogs (titles and filter names are user-visible too)
  'dlg.open': 'Select a video',
  'dlg.subs': 'Select external subtitles',
  'dlg.batch': 'Batch: select videos to apply the current settings to',
  'flt.media': 'Media',
  'flt.all': 'All files',
  'flt.subs': 'Subtitles',
  'flt.video': 'Video',
  // sentences the components compose and park in state (error bar, subtitle previews)
  'err.extract':
    'Failed to extract the subtitle (the track may not be a text subtitle; e.g. hdmv_pgs / dvd_subtitle cannot be burned in)',
  'prev.bitmap': '(bitmap subtitle, copy-only)',
  // help-card chrome and the demo captions
  'help.aria': 'Help: {title}',
  'help.what': 'What it does',
  'help.cost': 'What it costs',
  'demo.mdat': 'mdat · media data',
  'demo.faststart': 'Index moved to the head: it plays while downloading',
  'demo.pixfmt': 'One chroma layer stretched 2x: luma keeps every sample, chroma keeps one in two',
  'demo.finer': 'Finer',
  'demo.leaner': 'Leaner',
  'demo.crf': 'Size moves the opposite way',

  // ---- pass-through sentences thrown verbatim by the pure modules (matched by speak() below) ----
  // command.ts checks
  'ck.noVideo': 'No video has been opened yet.',
  'ck.noStream': 'No stream is kept; the output would be an empty file.',
  'ck.copyVf':
    'The video goes through {n} processing steps; video codec cannot be "copy", or all these effects are lost.',
  'ck.upscale': 'Target height {target} exceeds source height {srcH}; upscaling only gets blurrier and bigger.',
  'ck.pad':
    'Pad canvas {pw}×{ph} is smaller than the source {sw}×{sh}; ffmpeg will report “Padded dimensions cannot be smaller than input dimensions”.',
  'ck.copyVol': 'Volume/loudness filters require re-encoding the audio; the audio is currently set to copy.',
  'ck.volLoud': 'Volume and loudness normalization are both on; normalization will override the manual multiplier.',
  'ck.trimOrder': 'End time is earlier than the start time.',
  'ck.movText': 'MP4 soft subtitles use mov_text; some TVs/boxes do not accept it; mkv is the safe choice.',
  'ck.bitmapMp4':
    's:{rels} is a Blu-ray bitmap subtitle; mp4 cannot hold it (mov_text accepts text subtitles only), and running will report “Subtitle encoding currently only possible from text to text or bitmap to bitmap”.',
  'ck.bitmapBurn': 'Bitmap subtitles cannot be burned in: the subtitles filter only reads text subtitles and cannot extract an srt.',
  'ck.burnInfo':
    'Burning embedded subtitles: when selected they are extracted to a temp srt first, because the subtitles filter reads files, not streams.',
  'ck.noPath': 'No output path given.',
  'ck.samePath': 'Output path is the same as the source file; it would destroy the source.',
  'ck.exists': 'Output file already exists ({mb} MB); running will overwrite it directly.',
  'ck.extClash':
    'Output name ends in .{ext} but the container is {c}: ffmpeg picks the container by extension, so the product will be .{ext}.',
  'ck.extNone':
    'Output name has no extension while the container is {c}: ffmpeg picks the container by extension, so the product would have no format.',
  'ck.fourK': 'Source is 4K and scaling is off; CPU encoding will be very slow.',
  // one-click fix labels
  'fix.x264': 'Use x264',
  'fix.scaleOff': 'Turn off scaling',
  'fix.aac': 'Use aac',
  'fix.mkv': 'Switch to mkv',
  'fix.mkvBitmap': 'Switch to mkv, copy bitmap subs',
  'fix.soft': 'Use soft subtitles',
  'fix.rename': 'Save under a new name',
  'fix.changeExt': 'Change to .{ext}',
  'fix.appendExt': 'Append .{ext}',
  'fix.down1080': 'Downscale to 1080p',
  // command.ts level / switch reasons
  'lv.noProbe': '{p}p: no video opened yet, source height unknown',
  'lv.noVideo': '{p}p: no video kept, scaling has nothing to act on',
  'lv.over': '{p}p exceeds source height {srcH}; that is upscaling, not selectable',
  'lv.ok': 'Scale to {p}p (source height {srcH})',
  'sw.noProbe': 'No video opened yet; scaling has nothing to act on',
  'sw.noVideo': 'No video kept; scaling has nothing to act on',
  'sw.over': 'Source height {srcH}: both 1080p and 2160p would upscale, not selectable',
  // jobs.ts: status line, detail line, summary
  'job.queued': 'Queued',
  'job.starting': 'Starting',
  'job.running': 'Running {pct}%',
  'job.done': 'Done {size}',
  'job.failed': 'Failed',
  'job.stopped': 'Stopped',
  'job.cancelled': 'Cancelled',
  'job.almost': 'almost done',
  'job.eta': 'about {time} left',
  'job.elapsed': '{sec} s elapsed',
  'sum.running': 'Running {count}',
  'sum.queued': 'Queued {count}',
  'sum.done': 'Done {count}',
  'sum.failed': 'Failed {count}',
  'sum.stopped': 'Stopped {count}',
  'sum.empty': 'Queue empty',
  // jobs.ts: submit / batch errors and notes
  'fs.noVideo': 'No video opened yet.',
  'fs.notExtracted': 'Subtitles have not been extracted yet; wait a moment before submitting.',
  'fs.clash': 'Output name clashed with one already queued, renamed to {file}',
  'bt.noVideo': 'No main video stream',
  'bt.audio': 'Only {kept}/{want} audio tracks matched',
  'bt.extSub': 'External subtitle file has no counterpart; batch skips it',
  'bt.noMatch': 'No subtitle track matching "{name}" was found; this file carries no subtitles',
  'bt.bitmap': '"{name}" is a bitmap subtitle in this track; it cannot be burned in, skipped',
  'bt.clash': 'Output name clashed, renamed to {file}',
  'bt.extractFailed': 'Subtitle extraction failed; this job carries no subtitles',
  // probeFile's own refusals and the human name for an untagged track
  'err.ffmpeg': 'ffmpeg not found',
  'err.read': 'Cannot read file: {path}',
  'untitled': 'Untitled'
}

/** Chinese counterpart of everything typed by hand above (the help/codec zh is below) */
const ZH: Record<string, string> = {
  'btn.open': '打开视频',
  'btn.opening': '探测中…',
  'btn.batch': '批量套用',
  'top.none': '尚未打开视频',
  'top.streams': '{count} 条轨道',
  'chip.bad': 'ffmpeg 不可用',
  'chip.ok': 'ffmpeg 就绪',
  'btn.settings': '设置',
  'set.title': '设置',
  'set.lang': '语言',
  'set.langHint': '界面文字用哪一种语言',
  'set.theme': '主题',
  'set.themeHint': '浅色、深色或跟随系统',
  'set.version': '版本 {version}',
  'btn.back': '返回',
  'card.streams': '要保留的轨道',
  'streams.hint': '打开视频后，在这里勾选要保留的视频 / 音频 / 字幕轨。',
  'grp.video': '视频',
  'grp.audio': '音频',
  'grp.subs': '字幕',
  'tag.cover': '（封面）',
  'tag.default': '（默认）',
  'tag.bitmap': '（位图）',
  'stream.noVideo': '不保留视频',
  'stream.noAudio': '没有音轨',
  'btn.extSub': '+ 外挂字幕',
  'sub.mode': '字幕模式',
  'sub.soft': '软字幕（封装进容器）',
  'sub.burn': '烧录进画面',
  'card.chain': '处理链',
  'eq.bright': '亮度',
  'eq.contrast': '对比度',
  'eq.sat': '饱和度',
  'trim.start': '起点 00:01:00',
  'trim.end': '终点 00:02:30',
  'trim.fast': '快速定位',
  'pos.br': '右下',
  'pos.bl': '左下',
  'pos.tr': '右上',
  'pos.tl': '左上',
  'lbl.options': '选项',
  'extra.ph': '原样追加到命令末尾',
  'card.output': '输出',
  'lbl.crf': 'CRF',
  'btn.saveAs': '另存为',
  'card.checks': '检查',
  'checks.none': '没有发现问题。',
  'card.command': '命令行',
  'btn.copy': '复制命令',
  'btn.copied': '已复制',
  'btn.submit': '提交任务',
  'btn.stopAll': '全部停止',
  'btn.clear': '清除已完成',
  'queue.empty': '队列里没有任何任务。',
  'btn.stop': '停止',
  'btn.remove': '移除',
  'dlg.open': '选择视频',
  'dlg.subs': '选择外挂字幕',
  'dlg.batch': '批量：选择要套用当前设置的视频',
  'flt.media': '媒体文件',
  'flt.all': '所有文件',
  'flt.subs': '字幕文件',
  'flt.video': '视频',
  'err.extract': '字幕提取失败（这条轨可能不是文本字幕；例如 hdmv_pgs / dvd_subtitle 无法烧录）',
  'prev.bitmap': '（位图字幕，只能直拷）',
  'help.aria': '帮助：{title}',
  'help.what': '它做什么',
  'help.cost': '它有什么代价',
  'demo.mdat': 'mdat · 媒体数据',
  'demo.faststart': '索引挪到头部：边下载边就能播',
  'demo.pixfmt': '一层色度横向拉伸 2 倍：亮度保留每个采样，色度每两个留一个',
  'demo.finer': '更细腻',
  'demo.leaner': '更省',
  'demo.crf': '体积朝反方向变化',

  'ck.noVideo': '还没有打开任何视频。',
  'ck.noStream': '一条轨道都没保留，输出会是个空文件。',
  'ck.copyVf': '视频要经过 {n} 个处理步骤；视频编码不能是 "copy"，否则这些效果全部丢失。',
  'ck.upscale': '目标高度 {target} 超过源高度 {srcH}；放大只会更糊、更大。',
  'ck.pad': '补边画布 {pw}×{ph} 比源 {sw}×{sh} 还小；ffmpeg 会直接报 “Padded dimensions cannot be smaller than input dimensions”。',
  'ck.copyVol': '音量/响度滤镜需要重编音频；当前音频设成了 copy。',
  'ck.volLoud': '音量与响度归一化同时开着；归一化会盖过手动倍率。',
  'ck.trimOrder': '终点早于起点。',
  'ck.movText': 'MP4 软字幕走 mov_text；部分电视/盒子不认；mkv 才是稳妥选择。',
  'ck.bitmapMp4':
    's:{rels} 是蓝光位图字幕；mp4 装不下（mov_text 只收文本字幕），跑起来会报 “Subtitle encoding currently only possible from text to text or bitmap to bitmap”。',
  'ck.bitmapBurn': '位图字幕无法烧录：subtitles 滤镜只读文本字幕，提不出 srt。',
  'ck.burnInfo': '烧录内嵌字幕：勾选后会先提取成临时 srt，因为 subtitles 滤镜读的是文件，不是轨道。',
  'ck.noPath': '未给出输出路径。',
  'ck.samePath': '输出路径与源文件相同；这会毁掉源文件。',
  'ck.exists': '输出文件已存在（{mb} MB）；跑起来会直接覆盖它。',
  'ck.extClash': '输出名以 .{ext} 结尾，容器却是 {c}：ffmpeg 按扩展名选容器，成品会是 .{ext}。',
  'ck.extNone': '输出名没有扩展名，容器却是 {c}：ffmpeg 按扩展名选容器，成品会没有格式。',
  'ck.fourK': '源是 4K 且缩放未开；CPU 编码会非常慢。',
  'fix.x264': '改用 x264',
  'fix.scaleOff': '关闭缩放',
  'fix.aac': '改用 aac',
  'fix.mkv': '切到 mkv',
  'fix.mkvBitmap': '切到 mkv，位图字幕直拷',
  'fix.soft': '改用软字幕',
  'fix.rename': '换个名字另存',
  'fix.changeExt': '改成 .{ext}',
  'fix.appendExt': '补上 .{ext}',
  'fix.down1080': '缩到 1080p',
  'lv.noProbe': '{p}p：还没打开视频，源高度未知',
  'lv.noVideo': '{p}p：没有保留视频，缩放无从作用',
  'lv.over': '{p}p 超过源高度 {srcH}；那是放大，不可选',
  'lv.ok': '缩放到 {p}p（源高度 {srcH}）',
  'sw.noProbe': '还没打开视频；缩放无从作用',
  'sw.noVideo': '没有保留视频；缩放无从作用',
  'sw.over': '源高度 {srcH}：1080p 与 2160p 都算放大，整行不可选',
  'job.queued': '排队中',
  'job.starting': '启动中',
  'job.running': '进行中 {pct}%',
  'job.done': '完成 {size}',
  'job.failed': '失败',
  'job.stopped': '已停止',
  'job.cancelled': '已取消',
  'job.almost': '即将完成',
  'job.eta': '约剩 {time}',
  'job.elapsed': '已用 {sec} 秒',
  'sum.running': '进行 {count}',
  'sum.queued': '排队 {count}',
  'sum.done': '完成 {count}',
  'sum.failed': '失败 {count}',
  'sum.stopped': '停止 {count}',
  'sum.empty': '队列为空',
  'fs.noVideo': '尚未打开视频。',
  'fs.notExtracted': '字幕还没提取完；稍等片刻再提交。',
  'fs.clash': '输出名与队列中已有任务冲突，改名为 {file}',
  'bt.noVideo': '没有主视频轨',
  'bt.audio': '音频轨只匹配上 {kept}/{want}',
  'bt.extSub': '外挂字幕文件没有对应物；批量跳过它',
  'bt.noMatch': '找不到与「{name}」匹配的字幕轨；这个文件不带字幕',
  'bt.bitmap': '「{name}」在这条轨里是位图字幕；无法烧录，已跳过',
  'bt.clash': '输出名冲突，改名为 {file}',
  'bt.extractFailed': '字幕提取失败；该任务不带字幕',
  'err.ffmpeg': '未找到 ffmpeg',
  'err.read': '读不到文件：{path}',
  'untitled': '未命名'
}

/** Chinese copy of the help cards, keyed exactly like HELP (en comes from help.ts itself) */
const HELP_ZH: Record<HelpKey, { title: string; what: string; cost: string }> = {
  video: {
    title: '视频（保留哪条轨）',
    what: '只保留一条视频轨，按类型内的相对序号挑（v:0、v:1），不是 ffmpeg 的全局流号；选「不保留视频」会写 -vn。',
    cost: '选错轨会把静态封面当正片重编（挂着「（封面）」标记的那张是图片，不是影片）；不保留视频时，缩放和补边都无从作用。'
  },
  audio: {
    title: '音频（保留哪些轨）',
    what: '音频可以多留几条：每勾一条就多一个 `-map 0:a:N`，按勾选顺序；一条不勾就写 `-an`。',
    cost: '每多一条轨就多一份音频拷贝；192k 的 aac 大约每小时 85 MB。打开文件时会预选源里标了 default 的那条；语言标记不会替你选。'
  },
  sub: {
    title: '字幕（保留哪些轨）',
    what: '挑要带进输出的字幕轨：内嵌的按类型内相对序号（s:0、s:1）；外挂字幕按 `-i` 出现顺序各占一个输入序号（ext:0）。',
    cost: '位图字幕（hdmv_pgs、dvd_subtitle）既不能转成文本、也不能烧进画面：只能直拷，而且只有 mkv 装得下。'
  },
  submode: {
    title: '字幕模式',
    what: '软字幕把轨道封装进容器，播放器可以开关、换语言；烧录把字形写进像素，从此不可移除。',
    cost: '烧录必须重编视频，还要先把内嵌轨提取成临时 srt（subtitles 滤镜读的是文件，不是轨道）；mp4 里的软字幕只走 mov_text，一些电视和盒子不认。'
  },
  scale: {
    title: '缩放',
    what: '打开后二选一：1080p 或 2160p。档位就是高度；宽度按源比例取到偶数（4K 降到 1080p 得 1920x1080）。',
    cost: '降档必须重编，视频编码因此不能是 "copy"；4K 到 1080p 是整条命令里最慢的一步。高于源的档位会置灰——放大只会更糊、更大。'
  },
  pad: {
    title: '补边',
    what: '把画面放进一块指定画布（比如横屏放进竖屏）；画面本身不缩放，差出来的部分是黑边。',
    cost: '补边是滤镜：打开就强制重编；画布比源小会让 ffmpeg 直接报错；黑边几乎不吃码率，但分辨率一变，体积和耗时都跟着变。'
  },
  fps: {
    title: '帧率',
    what: '用 fps 滤镜设定帧率：低升高是补帧，高降低是丢帧；画面内容本身不变。',
    cost: '改帧率必须重编；30 提到 60 不会更清晰，只是把同样的动作摊到更多帧上，体积和耗时都涨；丢帧可能表现为卡顿。'
  },
  trim: {
    title: '裁剪',
    what: '只取起点到终点之间那一段。「快速定位」把 `-ss` 放在 `-i` 前面、按关键帧跳；不勾则放在后面、逐帧解到该点。',
    cost: '精确定位要把起点之前的一切都解码——长视频上差距可达几十倍；快速定位多冲过去的那几秒找不回来。'
  },
  eq: {
    title: '色彩',
    what: '亮度、对比度、饱和度三个数字，走 eq 滤镜；1 是原样。',
    cost: '调色彩必须重编；提亮度会把噪点和色带一起放大；压暗会丢暗部细节。'
  },
  vol: {
    title: '音量',
    what: '用一个倍率整体推或拉音量；1 是不变，1.5 倍约合 +3.5 dB。',
    cost: '需要重编音频，且与音频编码 "copy" 冲突（检查区会报错误）；往上推有爆音风险；想拉平响度请用响度归一化。'
  },
  loud: {
    title: '响度归一化',
    what: 'loudnorm 把整段拉到 -16 LUFS 的目标响度，并把真峰值限制在 -1.5 dB。',
    cost: '界面跑的是单遍算法，瞬时峰值落点不精确；要精确得两遍；和手动音量同时开着时，归一化会盖过倍率；也需要重编音频。'
  },
  text: {
    title: '文字水印',
    what: 'drawtext 把一行字盖进画面；可选字号和四角之一的位置；颜色是 85% 不透明度的白。',
    cost: '烘进像素就再也拿不掉，而且必须重编；字体写死微软雅黑，文字里的冒号和单引号需要转义；缺这个字体时 ffmpeg 直接报错。'
  },
  container: {
    title: '容器',
    what: '决定封装格式，也决定输出名的扩展名——ffmpeg 按扩展名选容器。',
    cost: '换容器不动画质，只换兼容性和装得下的东西：位图字幕只装得进 mkv，mp4 软字幕只走 mov_text。'
  },
  vcodec: {
    title: '视频编码',
    what: '画面用哪个编码器：libx264、libx265 跑在 CPU 上、兼容性最好；nvenc 系跑在 GPU 上、快得多；copy 完全不编码，把原流搬过去。',
    cost: '选了 copy，所有视频滤镜和质量档位都不生效（检查区会报错误）；x265 比 x264 大约省 20-30%，但慢好几倍；GPU 编码同画质下略大。'
  },
  crf: {
    title: '质量 / 速度',
    what: 'CRF 是"够好就停"的标尺：越小越细腻，越大越省；preset 是你愿意花多少时间去换更省的编码。',
    cost: 'CRF 每降一档文件大约涨 12-15%；preset 从 fast 挪到 slow 只省几个百分点，耗时却翻倍。'
  },
  acodec: {
    title: '音频（编码与码率）',
    what: '音频编码器和码率：aac 兼容性最好，libopus 同码率更省，copy 不重编直接搬流。',
    cost: '选了 copy 码率框就不进命令（重编时才有 `-b:a`），音量/响度滤镜也和它冲突；mp4 里的 opus 有些播放器不认。'
  },
  faststart: {
    title: 'faststart',
    what: '把 mp4 的索引（moov atom）从文件尾部挪到头部，网盘和网页就能边下边播，不必等整份下完。',
    cost: '文件要多过一遍，收尾变慢、还要占临时磁盘；这个开关只在容器是 mp4 且画面重编时才写——mkv 或 "copy" 时毫无作用。'
  },
  pixfmt: {
    title: 'yuv420p',
    what: '把画面折成 4:2:0 8 位存储：亮度留每个采样，色度横向每两个留一个。网页、手机和电视盒子一般只认这一档。',
    cost: '色度细节减半，10 bit 的源也被压回 8 bit；只在保留视频且重编时才写——视频编码 "copy" 时毫无作用。'
  },
  extra: {
    title: '附加参数',
    what: '原样追加到命令末尾、输出路径之前，用来放界面没有提供的设置。',
    cost: '按空白切分，含空格或引号的参数会被拆散；与界面设置重复时以它为准，检查区看不出它写错了什么。'
  },
  outpath: {
    title: '输出到',
    what: '成品落在哪、叫什么。在你手动输入之前，它跟着源目录、沿用主干名，把缩放档位和容器写进名字（例如 source_1080p.mkv）。',
    cost: '一旦手输过，主干就不再覆盖，但扩展名仍跟着容器走；名字和队列里已有的撞车时自动让位成 `_2`、`_3`。'
  }
}

/** Chinese suffixes of the codec dropdowns (video and audio both have a "copy" — separate maps keep them apart) */
const VCODEC_ZH: Record<string, string> = {
  libx264: 'CPU 编码，兼容性最好',
  libx265: '同画质小 20-30%，慢好几倍',
  copy: '不重编直接拷流；所有视频处理都不生效',
  h264_nvenc: 'GPU 编码，快得多，同画质略大',
  hevc_nvenc: 'GPU 编码且更省，但比 x265 略大',
  libsvtav1: '文件最小，速度慢；播放器支持看设备'
}
const ACODEC_ZH: Record<string, string> = {
  aac: '兼容性最好；网页和手机都认',
  libopus: '同码率更省；老设备和 mp4 支持不全',
  copy: '不重编直接拷流；音量和响度都不起作用',
  ac3: '杜比 5.1；家庭影院和老碟机认',
  eac3: '杜比加；比 ac3 更省；支持的设备更少'
}

// Generate the en side of the help cards and codec notes straight from help.ts (VC-085: exactly one copy),
// and land the zh counterpart under the same keys.
for (const [k, e] of Object.entries(HELP) as Array<[HelpKey, HelpEntry]>) {
  EN[`help.${k}.title`] = e.title
  EN[`help.${k}.what`] = e.what
  EN[`help.${k}.cost`] = e.cost
  ZH[`help.${k}.title`] = HELP_ZH[k].title
  ZH[`help.${k}.what`] = HELP_ZH[k].what
  ZH[`help.${k}.cost`] = HELP_ZH[k].cost
}
for (const c of VCODECS) {
  EN[`vc.${c.v}`] = c.note
  ZH[`vc.${c.v}`] = VCODEC_ZH[c.v]!
}
for (const c of ACODECS) {
  EN[`ac.${c.v}`] = c.note
  ZH[`ac.${c.v}`] = ACODEC_ZH[c.v]!
}

export const STR: Dict = { en: EN, zh: ZH }

/* ---------------- translate-at-display for the pure modules' finished sentences ---------------- */

interface Rule {
  re: RegExp
  key: string
  vars?: (m: RegExpMatchArray) => Record<string, unknown>
}

/** Sentence shapes, in match order; anything unrecognised passes through untouched (backend and ffmpeg
 * wording included — that copy belongs to the bundled backend, not to this dictionary) */
const RULES: Rule[] = [
  // command.ts: checks
  { re: /^No video has been opened yet\.$/, key: 'ck.noVideo' },
  { re: /^No stream is kept; the output would be an empty file\.$/, key: 'ck.noStream' },
  {
    re: /^The video goes through (\d+) processing steps; video codec cannot be "copy", or all these effects are lost\.$/,
    key: 'ck.copyVf',
    vars: (m) => ({ n: m[1] })
  },
  {
    re: /^Target height (\d+) exceeds source height (\d+); upscaling only gets blurrier and bigger\.$/,
    key: 'ck.upscale',
    vars: (m) => ({ target: m[1], srcH: m[2] })
  },
  {
    re: /^Pad canvas (\d+)×(\d+) is smaller than the source (\d+)×(\d+); ffmpeg will report/,
    key: 'ck.pad',
    vars: (m) => ({ pw: m[1], ph: m[2], sw: m[3], sh: m[4] })
  },
  { re: /^Volume\/loudness filters require re-encoding the audio; the audio is currently set to copy\.$/, key: 'ck.copyVol' },
  { re: /^Volume and loudness normalization are both on; normalization will override the manual multiplier\.$/, key: 'ck.volLoud' },
  { re: /^End time is earlier than the start time\.$/, key: 'ck.trimOrder' },
  { re: /^MP4 soft subtitles use mov_text; some TVs\/boxes do not accept it; mkv is the safe choice\.$/, key: 'ck.movText' },
  {
    re: /^s:([\d, s:]+) is a Blu-ray bitmap subtitle; mp4 cannot hold it/,
    key: 'ck.bitmapMp4',
    vars: (m) => ({ rels: m[1] })
  },
  {
    re: /^Bitmap subtitles cannot be burned in: the subtitles filter only reads text subtitles and cannot extract an srt\.$/,
    key: 'ck.bitmapBurn'
  },
  { re: /^Burning embedded subtitles: when selected they are extracted to a temp srt first/, key: 'ck.burnInfo' },
  { re: /^No output path given\.$/, key: 'ck.noPath' },
  { re: /^Output path is the same as the source file; it would destroy the source\.$/, key: 'ck.samePath' },
  {
    re: /^Output file already exists \((\d+\.\d) MB\); running will overwrite it directly\.$/,
    key: 'ck.exists',
    vars: (m) => ({ mb: m[1] })
  },
  {
    re: /^Output name ends in \.([a-z0-9]+) but the container is ([a-z0-9]+): ffmpeg picks the container by extension, so the product will be \.[a-z0-9]+\.$/,
    key: 'ck.extClash',
    vars: (m) => ({ ext: m[1], c: m[2] })
  },
  {
    re: /^Output name has no extension while the container is ([a-z0-9]+): ffmpeg picks the container by extension, so the product would have no format\.$/,
    key: 'ck.extNone',
    vars: (m) => ({ c: m[1] })
  },
  { re: /^Source is 4K and scaling is off; CPU encoding will be very slow\.$/, key: 'ck.fourK' },
  // command.ts: one-click fixes
  { re: /^Use x264$/, key: 'fix.x264' },
  { re: /^Turn off scaling$/, key: 'fix.scaleOff' },
  { re: /^Use aac$/, key: 'fix.aac' },
  { re: /^Switch to mkv, copy bitmap subs$/, key: 'fix.mkvBitmap' },
  { re: /^Switch to mkv$/, key: 'fix.mkv' },
  { re: /^Use soft subtitles$/, key: 'fix.soft' },
  { re: /^Save under a new name$/, key: 'fix.rename' },
  { re: /^Change to \.([a-z0-9]+)$/, key: 'fix.changeExt', vars: (m) => ({ ext: m[1] }) },
  { re: /^Append \.([a-z0-9]+)$/, key: 'fix.appendExt', vars: (m) => ({ ext: m[1] }) },
  { re: /^Downscale to 1080p$/, key: 'fix.down1080' },
  // command.ts: scale levels and the switch
  { re: /^(\d+)p: no video opened yet, source height unknown$/, key: 'lv.noProbe', vars: (m) => ({ p: m[1] }) },
  { re: /^(\d+)p: no video kept, scaling has nothing to act on$/, key: 'lv.noVideo', vars: (m) => ({ p: m[1] }) },
  {
    re: /^(\d+)p exceeds source height (\d+); that is upscaling, not selectable$/,
    key: 'lv.over',
    vars: (m) => ({ p: m[1], srcH: m[2] })
  },
  { re: /^Scale to (\d+)p \(source height (\d+)\)$/, key: 'lv.ok', vars: (m) => ({ p: m[1], srcH: m[2] }) },
  { re: /^No video opened yet; scaling has nothing to act on$/, key: 'sw.noProbe' },
  { re: /^No video kept; scaling has nothing to act on$/, key: 'sw.noVideo' },
  {
    re: /^Source height (\d+): both 1080p and 2160p would upscale, not selectable$/,
    key: 'sw.over',
    vars: (m) => ({ srcH: m[1] })
  },
  // jobs.ts: status, detail, summary (the anchored short forms are ordered so no two collide)
  { re: /^Queued$/, key: 'job.queued' },
  { re: /^Starting$/, key: 'job.starting' },
  { re: /^Running (\d+)%$/, key: 'job.running', vars: (m) => ({ pct: m[1] }) },
  { re: /^Done (\d+(?:\.\d+)?(?: GB| MB| KB))$/, key: 'job.done', vars: (m) => ({ size: m[1] }) },
  { re: /^Failed$/, key: 'job.failed' },
  { re: /^Stopped$/, key: 'job.stopped' },
  { re: /^Cancelled$/, key: 'job.cancelled' },
  { re: /^almost done$/, key: 'job.almost' },
  { re: /^about (\d+:\d{2}) left$/, key: 'job.eta', vars: (m) => ({ time: m[1] }) },
  { re: /^(\d+) s elapsed$/, key: 'job.elapsed', vars: (m) => ({ sec: m[1] }) },
  { re: /^Running (\d+)$/, key: 'sum.running', vars: (m) => ({ count: m[1] }) },
  { re: /^Queued (\d+)$/, key: 'sum.queued', vars: (m) => ({ count: m[1] }) },
  { re: /^Done (\d+)$/, key: 'sum.done', vars: (m) => ({ count: m[1] }) },
  { re: /^Failed (\d+)$/, key: 'sum.failed', vars: (m) => ({ count: m[1] }) },
  { re: /^Stopped (\d+)$/, key: 'sum.stopped', vars: (m) => ({ count: m[1] }) },
  { re: /^Queue empty$/, key: 'sum.empty' },
  // jobs.ts: submit errors, clash and batch notes
  { re: /^No video opened yet\.$/, key: 'fs.noVideo' },
  { re: /^Subtitles have not been extracted yet; wait a moment before submitting\.$/, key: 'fs.notExtracted' },
  {
    re: /^Output name clashed with one already queued, renamed to (.+)$/,
    key: 'fs.clash',
    vars: (m) => ({ file: m[1] })
  },
  { re: /^No main video stream$/, key: 'bt.noVideo' },
  { re: /^Only (\d+)\/(\d+) audio tracks matched$/, key: 'bt.audio', vars: (m) => ({ kept: m[1], want: m[2] }) },
  { re: /^External subtitle file has no counterpart; batch skips it$/, key: 'bt.extSub' },
  {
    re: /^No subtitle track matching "(.+?)" was found; this file carries no subtitles$/,
    key: 'bt.noMatch',
    vars: (m) => ({ name: m[1] })
  },
  {
    re: /^"(.+?)" is a bitmap subtitle in this track; it cannot be burned in, skipped$/,
    key: 'bt.bitmap',
    vars: (m) => ({ name: m[1] })
  },
  { re: /^Output name clashed, renamed to (.+)$/, key: 'bt.clash', vars: (m) => ({ file: m[1] }) },
  { re: /^Subtitle extraction failed; this job carries no subtitles$/, key: 'bt.extractFailed' },
  // probeFile / state.ts / VcpApp previews
  { re: /^ffmpeg not found$/, key: 'err.ffmpeg' },
  { re: /^Cannot read file: (.+)$/, key: 'err.read', vars: (m) => ({ path: m[1] }) },
  { re: /^\(bitmap subtitle, copy-only\)$/, key: 'prev.bitmap' },
  { re: /^Untitled$/, key: 'untitled' }
]

/** One finished sentence from a pure module → the same sentence in the language now spoken */
export function speak(lang: Lang, message: string): string {
  for (const rule of RULES) {
    const hit = rule.re.exec(message)
    if (hit) return t(lang, STR, rule.key, rule.vars ? rule.vars(hit) : {})
  }
  return message
}

/** The same for joined lines (queue summary joins with " · ", batch notes with "; "): whole-line match
 * first, otherwise each segment goes through speak() on its own; ffmpeg / backend lines stay raw */
export function speakJoin(lang: Lang, message: string): string {
  const whole = speak(lang, message)
  if (whole !== message) return whole
  for (const sep of [' · ', '; ']) {
    if (message.includes(sep)) return message.split(sep).map((part) => speak(lang, part)).join(sep)
  }
  return message
}

/** A message parked in component state: dictionary {key,vars} or an untranslatable {raw} */
export type Msg = { key: string; vars?: Record<string, unknown> } | { raw: string }
