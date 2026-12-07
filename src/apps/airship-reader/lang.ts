import { t, type Dict, type Lang } from '@airship/sdk'

/**
 * Reader's own words: en is the wording pinned verbatim by the BK book and the cases,
 * zh is its counterpart. The machinery (detection, switcher, persistence) is the SDK's;
 * this file only holds sentences. Book titles, author names and the EPUB / MOBI format
 * names are data, not wording — they never enter the dictionary.
 */
export const STR: Dict = {
  en: {
    'shelf.title': 'Reader',
    'shelf.tagline': 'EPUB / MOBI, a library on this machine',
    'shelf.loading': 'Loading',
    'btn.import': 'Import books',
    'btn.importing': 'Importing…',
    'shelf.empty': 'The shelf is empty. Click Import books at the top right to try adding one.',
    'btn.remove': 'Remove',
    'dlg.removeQuestion': 'Remove "{title}" from the shelf? The local copy and its cover will be deleted too.',
    'dlg.pickTitle': 'Select books to import',
    'dlg.filterBooks': 'E-books',
    'dlg.filterAll': 'All files',
    'reader.back': 'Back to shelf',
    'reader.contents': 'Contents',
    'reader.tocItem': 'Item {n}',
    'btn.settings': 'Settings',
    'settings.language': 'Language',
    'settings.languageHint': 'Which language the interface speaks',
    'settings.theme': 'Theme',
    'settings.themeHint': 'Light, dark, or follow the system',
    'settings.version': 'Version {version}',
    'settings.back': 'Back',
    'hint.paging': 'Arrow keys / Space / Scroll to turn pages',
    'hint.section': 'Section {section} of {total}',
    'hint.about': 'about {percent}%',
    'err.cannotRead': 'Cannot read file: {path}'
  },
  zh: {
    'shelf.title': '阅读器',
    'shelf.tagline': 'EPUB / MOBI，本机上的书库',
    'shelf.loading': '正在加载',
    'btn.import': '导入图书',
    'btn.importing': '导入中…',
    'shelf.empty': '书架还是空的。点右上角「导入图书」试着加一本。',
    'btn.remove': '移除',
    'dlg.removeQuestion': '要把「{title}」从书架移除吗？本地副本和封面也会一并删除。',
    'dlg.pickTitle': '选择要导入的图书',
    'dlg.filterBooks': '电子书',
    'dlg.filterAll': '所有文件',
    'reader.back': '返回书架',
    'reader.contents': '目录',
    'reader.tocItem': '第 {n} 节',
    'btn.settings': '设置',
    'settings.language': '语言',
    'settings.languageHint': '界面文字用哪一种语言',
    'settings.theme': '主题',
    'settings.themeHint': '浅色、深色或跟随系统',
    'settings.version': '版本 {version}',
    'settings.back': '返回',
    'hint.paging': '方向键 / 空格 / 滚轮翻页',
    'hint.section': '第 {section} 节，共 {total} 节',
    'hint.about': '约 {percent}%',
    'err.cannotRead': '无法读取文件：{path}'
  }
}

/** Sentences thrown verbatim by our own renderer-side code: the BK book pins the English, so the
 * throwing code keeps speaking it and the UI translates at display time (same shape as icon's speak()).
 * Backend-side wording (library/backendStore) is deliberately not listed — it stays as it arrived. */
const PASS_THROUGH: Array<{ re: RegExp; key: string; vars?: (m: RegExpMatchArray) => Record<string, unknown> }> = [
  { re: /^Cannot read file: ([\s\S]+)$/, key: 'err.cannotRead', vars: (m) => ({ path: m[1] }) }
]

export function speak(lang: Lang, message: string): string {
  for (const rule of PASS_THROUGH) {
    const hit = rule.re.exec(message)
    if (hit) return t(lang, STR, rule.key, rule.vars ? rule.vars(hit) : {})
  }
  return message
}
