import type { Dict, Lang } from '@airship/sdk'

/**
 * Dago's own words: en is the wording pinned verbatim by the DG book (and by the existing cases),
 * zh is its counterpart. The machinery (detection, switcher, persistence) is the SDK's; this file
 * only holds sentences.
 *
 * The import is type-only on purpose: `time.ts` is in the backend chain (backend.ts → backendStore.ts
 * → time.ts), so this module must stay free of runtime SDK imports — the bundled backend.js would
 * otherwise drag the renderer's whole SDK along.
 */
export const STR: Dict = {
  en: {
    'head.count': 'Today {done} / {total}',
    'tray.tip': 'Dago · {done} checked off today, {total} total',
    'btn.data': 'Data',
    'btn.hide': 'Hide',
    'btn.export': 'Export to file',
    'btn.import': 'Import from file',
    'btn.bgChange': 'Change background',
    'btn.bgRemove': 'Remove background',
    'panel.hint':
      'The export format matches the mobile app (app: 打勾勾 / version: 1), so files move freely between the two.',
    'add.placeholder': 'Note a to-do here, press Enter to add',
    'btn.add': 'Add',
    'load.hint': 'Loading',
    'empty.hint': 'Nothing here yet. Write one above and press Enter.',
    'section.todo': 'To do',
    'section.done': 'Done',
    'row.check': 'Check off {title}',
    'row.uncheck': 'Uncheck {title}',
    'btn.edit': 'Edit',
    'btn.del': 'Delete',
    'btn.save': 'Save',
    'btn.cancel': 'Cancel',
    'enc.title': 'Click to edit this line',
    'confirm.delete': 'Delete "{title}"? The created and completed times go with it.',
    'err.loadFailed': 'Load failed: {msg}',
    'flash.saveFailed': 'Save failed: this change may not have reached the local file',
    'flash.exported': 'Exported: {name}',
    'flash.exportFailed': 'Export failed',
    'flash.imported.one': 'Imported {count} task',
    'flash.imported.other': 'Imported {count} tasks',
    'flash.importFailed': 'Import failed',
    'flash.bgFailed': 'Failed to set the background',
    'dlg.export': 'Export Dago data',
    'dlg.import': 'Choose the Dago JSON file',
    'dlg.background': 'Choose a background image',
    'filter.json': 'JSON',
    'filter.images': 'Images',
    'fmt.stamp': '{month} {day} {clock}',
    'fmt.header': '{month} {day} · {wd}',
    'time.added': '{stamp} added',
    'time.done': '{stamp} done',
    'btn.settings': 'Settings',
    'btn.back': 'Back',
    'set.language': 'Language',
    'set.languageHint': 'Which language the interface speaks',
    'set.theme': 'Theme',
    'set.themeHint': 'Light, dark, or follow the system',
    'set.version': 'Version {version}'
  },
  zh: {
    'head.count': '今日 {done} / {total}',
    'tray.tip': 'Dago · 今天已勾 {done} 项，共 {total} 项',
    'btn.data': '数据',
    'btn.hide': '收起',
    'btn.export': '导出到文件',
    'btn.import': '从文件导入',
    'btn.bgChange': '更换背景图',
    'btn.bgRemove': '移除背景图',
    'panel.hint': '导出格式与手机应用一致（app: 打勾勾 / version: 1），两边文件可互导。',
    'add.placeholder': '在这里记一条待办，按回车添加',
    'btn.add': '添加',
    'load.hint': '正在加载',
    'empty.hint': '还没有待办。在上面写一条，按回车。',
    'section.todo': '待办',
    'section.done': '已完成',
    'row.check': '勾掉「{title}」',
    'row.uncheck': '取消勾掉「{title}」',
    'btn.edit': '编辑',
    'btn.del': '删除',
    'btn.save': '保存',
    'btn.cancel': '取消',
    'enc.title': '点击编辑这句话',
    'confirm.delete': '删除「{title}」？它的创建与完成时间会一并删除。',
    'err.loadFailed': '加载失败：{msg}',
    'flash.saveFailed': '保存失败：这次改动可能没有写进本地文件',
    'flash.exported': '已导出：{name}',
    'flash.exportFailed': '导出失败',
    'flash.imported.one': '导入了 {count} 条待办',
    'flash.imported.other': '导入了 {count} 条待办',
    'flash.importFailed': '导入失败',
    'flash.bgFailed': '背景图设置失败',
    'dlg.export': '导出 Dago 数据',
    'dlg.import': '选择 Dago 的 JSON 文件',
    'dlg.background': '选择背景图片',
    'filter.json': 'JSON 文件',
    'filter.images': '图片',
    'fmt.stamp': '{month}{day}日 {clock}',
    'fmt.header': '{month}{day}日 · {wd}',
    'time.added': '{stamp} 添加',
    'time.done': '{stamp} 完成',
    'btn.settings': '设置',
    'btn.back': '返回',
    'set.language': '语言',
    'set.languageHint': '界面文字用哪一种语言',
    'set.theme': '主题',
    'set.themeHint': '浅色、深色或跟随系统',
    'set.version': '版本 {version}'
  }
}

/** Weekday / month abbreviations by language. The en side is verbatim what the DG book and the
 * existing cases pin (e.g. "Nov 6 08:05 added"); zh uses the natural Chinese forms. */
export const WEEKDAYS: Record<Lang, string[]> = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  zh: ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
}

export const MONTHS: Record<Lang, string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  zh: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月']
}

/** Lookup for the time formatter: same fallthrough as the SDK's t (zh -> en -> the key itself),
 * re-implemented here only so this module keeps zero runtime imports (see the note above). */
export function phrase(lang: Lang, key: string, vars: Record<string, unknown> = {}): string {
  const text = STR[lang][key] ?? STR.en[key] ?? key
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole
  )
}
