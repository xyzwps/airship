import { t, type Dict, type Lang } from '@airship/app-kit'

/**
 * Icon Helper's own words: en is the wording pinned verbatim by the IC book, zh is its counterpart.
 * The machinery (detection, switcher, persistence) is the SDK's; this file only holds sentences.
 */
export const STR: Dict = {
  en: {
    'hint.body':
      'Give one SVG, get the standard Electron icons: `icon.ico` (Windows, 16/24/32/48/64/128/256), `icon.icns` (macOS, 16–1024) and `icon.png` (Linux, 512 × 512). Currently in {mode} mode.',
    'mode.dark': 'dark',
    'mode.light': 'light',
    'note.initial': 'Drop a .svg in, press "Pick an SVG file", or paste the source into the box below.',
    'note.ratio': 'Original ratio {w} : {h} (from {src}). Source: {label}',
    'note.fallback': 'This SVG has no viewBox and no numeric width/height; output as a 100 × 100 square. Source: {label}',
    'note.pngWritten': 'icon.png written to {path} ({edge} × {edge}, {kb} KB).',
    'note.icoWritten': 'icon.ico written to {path} ({frames}, 32-bit PNG per frame, {kb} KB).',
    'note.icnsWritten': 'icon.icns written to {path} ({entries} representations, 16–1024 px, {kb} KB).',
    'from.viewBox': 'viewBox',
    'from.attrs': "the root tag's width/height",
    'btn.pick': 'Pick an SVG file',
    'btn.png': 'Make icon.png ({edge} px)',
    'btn.ico': 'Make icon.ico ({n} frames)',
    'btn.icns': 'Make icon.icns ({n} entries)',
    'busy.rendering': 'Rendering…',
    'src.line': 'Source: {name}',
    'src.none': 'none yet',
    'src.pasted': 'pasted',
    'svg.aria': 'SVG source',
    'svg.placeholder': '<svg …> paste here, or pick a file with the button above',
    'preview.aria': 'Preview',
    'preview.alt': 'preview {size} px',
    'preview.empty': 'Nothing to preview yet',
    'dlg.pickTitle': 'Pick an SVG file',
    'dlg.savePng': 'Where to save icon.png',
    'dlg.saveIco': 'Where to save icon.ico',
    'dlg.saveIcns': 'Where to save icon.icns',
    'err.noSource': 'Give me an SVG first.',
    'err.notSvg': "That's not an SVG: there's no <svg> root tag.",
    'err.noPick': 'No file was picked; nothing changed.',
    'err.readFailed': "That SVG couldn't be read (it's off disk now, or it's a directory).",
    'err.noTarget': 'No save target picked; the file was not written.',
    'err.dropUnreadable':
      'The dropped file gave no bytes (the File object in this window is only a label). Use "Pick an SVG file" instead, or paste the source into the box below.',
    'pt.icoMin': 'An ico needs at least one frame.',
    'pt.icoSize': 'Frame size must be between 1 and {max} px, got {got}',
    'pt.icoDup': 'Only one frame per size: {size} appears twice',
    'pt.icoNotPng': 'Frame {n} ({size} px) is not a PNG',
    'pt.icoMismatch': 'Frame {n} claims {size} px but the image itself is {w} × {h}',
    'pt.icoHeaderShort': "This isn't an ico: the header can't even be read.",
    'pt.icoHeaderBad': "This isn't an ico: the reserved bytes or type don't match (an icon should be 0,0,1,0).",
    'pt.icnsMissing': 'An icns needs the {size} px frame.',
    'pt.icnsNotPng': 'ICNS {type} ({size} px) is not a PNG',
    'pt.icnsMismatch': 'ICNS {type} claims {size} px but the image itself is {w} × {h}',
    'pt.tainted': "Can't draw this SVG: it contains foreignObject or external references, and the browser won't give up its pixels.",
    'pt.broken': "This SVG won't load: the root tag is unclosed, or the syntax is broken.",
    'pt.noCanvas': 'No 2D canvas on this machine; nothing can be rendered.'
  },
  zh: {
    'hint.body':
      '给一个 SVG，得到标准 Electron 图标：`icon.ico`（Windows，16/24/32/48/64/128/256）、`icon.icns`（macOS，16–1024）和 `icon.png`（Linux，512 × 512）。当前为{mode}模式。',
    'mode.dark': '暗色',
    'mode.light': '亮色',
    'note.initial': '把 .svg 拖进来、按「选择 SVG 文件」，或把源码粘贴到下面的输入框。',
    'note.ratio': '原始比例 {w} : {h}（取自{src}）。来源：{label}',
    'note.fallback': '这个 SVG 没有 viewBox，也没有数字宽高；按 100 × 100 正方形输出。来源：{label}',
    'note.pngWritten': 'icon.png 已写入 {path}（{edge} × {edge}，{kb} KB）。',
    'note.icoWritten': 'icon.ico 已写入 {path}（{frames}，每帧 32 位 PNG，{kb} KB）。',
    'note.icnsWritten': 'icon.icns 已写入 {path}（{entries} 项尺寸，16–1024 px，{kb} KB）。',
    'from.viewBox': 'viewBox',
    'from.attrs': '根标签的 width/height',
    'btn.pick': '选择 SVG 文件',
    'btn.png': '制作 icon.png（{edge} px）',
    'btn.ico': '制作 icon.ico（{n} 帧）',
    'btn.icns': '制作 icon.icns（{n} 项）',
    'busy.rendering': '渲染中…',
    'src.line': '来源：{name}',
    'src.none': '暂无',
    'src.pasted': '粘贴内容',
    'svg.aria': 'SVG 源码',
    'svg.placeholder': '<svg …> 粘贴到这里，或用上面的按钮选择文件',
    'preview.aria': '预览',
    'preview.alt': '预览 {size} px',
    'preview.empty': '还没有可预览的内容',
    'dlg.pickTitle': '选择 SVG 文件',
    'dlg.savePng': 'icon.png 保存到哪里',
    'dlg.saveIco': 'icon.ico 保存到哪里',
    'dlg.saveIcns': 'icon.icns 保存到哪里',
    'err.noSource': '先给我一个 SVG。',
    'err.notSvg': '这不是 SVG：没有 <svg> 根标签。',
    'err.noPick': '没有选择文件；什么都没变。',
    'err.readFailed': '那个 SVG 读不出来（文件已不在磁盘上，或它是个目录）。',
    'err.noTarget': '没有选择保存位置；文件未写入。',
    'err.dropUnreadable': '拖入的文件没有给出内容（这个窗口里的 File 对象只是个标签）。请改用「选择 SVG 文件」，或把源码粘贴到下面的输入框。',
    'pt.icoMin': 'ico 至少需要一帧。',
    'pt.icoSize': '帧尺寸必须在 1 到 {max} px 之间，收到 {got}',
    'pt.icoDup': '每种尺寸只允许一帧：{size} 出现了两次',
    'pt.icoNotPng': '第 {n} 帧（{size} px）不是 PNG',
    'pt.icoMismatch': '第 {n} 帧声明 {size} px，图片本身却是 {w} × {h}',
    'pt.icoHeaderShort': '这不是 ico：连文件头都读不出来。',
    'pt.icoHeaderBad': '这不是 ico：保留字节或类型对不上（图标应为 0,0,1,0）。',
    'pt.icnsMissing': 'icns 需要 {size} px 那一帧。',
    'pt.icnsNotPng': 'ICNS {type}（{size} px）不是 PNG',
    'pt.icnsMismatch': 'ICNS {type} 声明 {size} px，图片本身却是 {w} × {h}',
    'pt.tainted': '画不了这个 SVG：它包含 foreignObject 或外部引用，浏览器不肯交出像素。',
    'pt.broken': '这个 SVG 加载不了：根标签没闭合，或语法坏了。',
    'pt.noCanvas': '这台机器上没有 2D 画布；什么都渲染不出来。'
  }
}

/** Sentences thrown verbatim by the pure modules (ico.ts / rasterize.ts): the IC book pins the English,
 * so the throwing code keeps speaking it and the UI translates at display time */
const PASS_THROUGH: Array<{ re: RegExp; key: string; vars?: (m: RegExpMatchArray) => Record<string, unknown> }> = [
  { re: /^An ico needs at least one frame\.$/, key: 'pt.icoMin' },
  { re: /^Frame size must be between 1 and (\d+) px, got (-?\d+)$/, key: 'pt.icoSize', vars: (m) => ({ max: m[1], got: m[2] }) },
  { re: /^Only one frame per size: (\d+) appears twice$/, key: 'pt.icoDup', vars: (m) => ({ size: m[1] }) },
  { re: /^Frame (\d+) \((\d+) px\) is not a PNG$/, key: 'pt.icoNotPng', vars: (m) => ({ n: m[1], size: m[2] }) },
  { re: /^Frame (\d+) claims (\d+) px but the image itself is (\d+) × (\d+)$/, key: 'pt.icoMismatch', vars: (m) => ({ n: m[1], size: m[2], w: m[3], h: m[4] }) },
  { re: /^This isn't an ico: the header can't even be read\.$/, key: 'pt.icoHeaderShort' },
  { re: /^An icns needs the (\d+) px frame\.$/, key: 'pt.icnsMissing', vars: (m) => ({ size: m[1] }) },
  { re: /^ICNS (\w+) \((\d+) px\) is not a PNG$/, key: 'pt.icnsNotPng', vars: (m) => ({ type: m[1], size: m[2] }) },
  { re: /^ICNS (\w+) claims (\d+) px but the image itself is (\d+) × (\d+)$/, key: 'pt.icnsMismatch', vars: (m) => ({ type: m[1], size: m[2], w: m[3], h: m[4] }) },
  { re: /^This isn't an ico: the reserved bytes or type don't match/, key: 'pt.icoHeaderBad' },
  { re: /^Can't draw this SVG: it contains foreignObject or external references/, key: 'pt.tainted' },
  { re: /^This SVG won't load: the root tag is unclosed/, key: 'pt.broken' },
  { re: /^No 2D canvas on this machine; nothing can be rendered\.$/, key: 'pt.noCanvas' }
]

export function speak(lang: Lang, message: string): string {
  for (const rule of PASS_THROUGH) {
    const hit = rule.re.exec(message)
    if (hit) return t(lang, STR, rule.key, rule.vars ? rule.vars(hit) : {})
  }
  return message
}
