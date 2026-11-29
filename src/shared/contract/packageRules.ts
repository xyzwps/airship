import type { AppMeta } from './app.ts'
import { APP_ID_PATTERN, badAppId } from './app.ts'

/**
 * 一个 airship 包的形状规矩（契约见 `src/apps/specs/package.md`）。
 *
 * 这份文件是**唯一的一份实现**：runtime 注册期调它，产包器（`@airship/cli`，仓库内的 `code/pack-app.mjs`
 * 是它的薄适配）也调它。从前两侧各写一份是因为 Node 解不开本仓的 TS，由用例把两份钉成相等；
 * 现在 contract 编译成 dist 的 JS，Node 装的就是这一份——"两侧逐字相同"从用例承诺变成了结构保证。
 * 带 `at` 的函数在原因前面拼"位置: "；产包侧传空串就得到不带头部的那份原话。
 */

/** The archive fails the shape check: every reason listed, none swallowed */
export const packageRejected = (name: string, reasons: readonly string[]): string =>
  `This package cannot run: ${name}\n${reasons.map((r) => '  · ' + r).join('\n')}`

/** 包目录名的后缀：`<id>` + 这个 */
export const PACKAGE_SUFFIX = '.airship'

/** 包清单的文件名，在包根 */
export const MANIFEST_NAME = 'manifest.json'

/** runtime 只认这一档包格式 */
export const SCHEMA_VERSION = 1

/** 入口文档的默认名字（清单不写 entry 就是它） */
export const DEFAULT_ENTRY = 'index.html'

/** 图标仍是文件约定，不进清单；源图只认 png 一张 */
export const ICON_NAME = 'icon.png'
export const ICON_PATTERN = /^icon\.png$/

/**
 * 已退场的源图格式（2026-11-26 起不再支持）。
 *
 * 包根或应用目录根出现它们要喊出来，不许静默当没看见——否则"只支持 png"这件事
 * 只在缺图时念一句，作者看着自己那张 svg 在包里躺着，以为还能用。
 */
export const RETIRED_ICON_PATTERN = /^icon\.(?:svg|jpe?g|jpeg|webp|gif|bmp)$/

/**
 * 包根那份 Windows 外壳图标（PK-036）。
 *
 * 它不是第二张图标：外壳（任务栏按钮、固定到任务栏那颗）只读磁盘上的 `.ico`，
 * 不认归档里的路径，也不认包内那张源图的格式。这张多尺寸（16~256）的 ico 由应用作者
 * 备在应用目录里，与源图一起被搬进产物目录、打进包根；产包期只搬不转（PK-039 缺了响亮失败），
 * 装包侧只取不转。
 */
export const WINDOWS_ICON_NAME = 'icon.ico'

/**
 * 后台程序在包根的条目名（约定，不是清单字段）。
 *
 * 源项目里放 `src/backend.ts` 或 `src/backend.js`，产包流水按约定编成包根的 `backend.js`；
 * runtime 看到归档根有这个条目就为它起进程，没有就没有——不声明、不配置。
 * utilityProcess.fork 吃的是磁盘上的真文件，所以包里那份必须是编译好的 JS（`.ts` 在产包期编掉）。
 */
export const PACKAGE_BACKEND_ENTRY = 'backend.js'

/** 包清单允许的键 */
export const ALLOWED_KEYS = [
  'id',
  'name',
  'description',
  'flush',
  'defaultWidth',
  'defaultHeight',
  'platforms',
  'schemaVersion',
  'sdkVersion',
  'entry'
] as const

/** 被明确驳回过的表现字段（与 AP-007 同一理由） */
export const REJECTED_KEYS = ['iconPath', 'icon', 'order'] as const

/** 包清单 = 应用清单 + id（由产包从 package.json name 注入，app.ts 不写）+ 包格式的三个字段 */
export interface PackageManifest extends AppMeta {
  /** Unique id; also its data dir name under `~/.airship/data/` */
  id: string
  schemaVersion: number
  sdkVersion: string
  entry?: string
}

/** 一级目录名是不是一个包（暂存与备份目录都不是，见 PK-007） */
export function isPackageDir(name: string): boolean {
  return name.endsWith(PACKAGE_SUFFIX)
}

/** 从包目录名取 id：`life.airship` → `life` */
export function idOfPackageDir(name: string): string {
  return name.slice(0, -PACKAGE_SUFFIX.length)
}

/** 这份清单要加载哪个入口文档 */
export function entryOf(manifest: PackageManifest): string {
  return typeof manifest.entry === 'string' && manifest.entry !== '' ? manifest.entry : DEFAULT_ENTRY
}

/**
 * 包内相对路径的判据：不许以 `/` 开头、不许含 `..` 段、不许有 Windows 或 URL 里带语义的字符。
 * 入口名会被拼进 `airship://<id>/<entry>` 与磁盘路径，这两侧都经不起越界。
 */
export function isInsidePackagePath(value: string): boolean {
  if (value.startsWith('/') || value.startsWith('\\')) return false
  if (/[<>:"|?*%#]/.test(value)) return false
  return !value.split(/[\\/]/).includes('..')
}

/**
 * PK-001：id 的形状。返回值是要给人读的那一句，合格返回 null。
 *
 * 为什么只挡这一批字符：实测下来 id 进 URL 段与进 Windows 目录名，会坏的就四类——
 * `#`/`?` 截断、`%` 让校验值与落盘值分叉、NTFS 非法字符、空白；全小写顺带把大小写折叠的撞名也消掉了。
 * 那句话的正文住在 `badAppId`（app.ts），这里只判。
 */
export function idShapeProblem(id: unknown): string | null {
  if (typeof id !== 'string' || id === '') return 'The manifest has no id, or the id is not a string'
  return APP_ID_PATTERN.test(id) ? null : badAppId(id)
}

/**
 * 包清单的形状判定。返回**人读的原因列表**，空数组就是通过。
 *
 * 清单字段的通用规矩住在 `manifestProblems()`（app.ts 与包清单共用的那份），
 * 注册期两边都调；这里判的是包格式独有的那一圈。
 */
export function packageManifestProblems(manifest: unknown, at = ''): string[] {
  const p = at ? `${at}: ` : ''
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    return [`${p}The manifest must be a JSON object`]
  }
  const m = manifest as Record<string, unknown>
  const out: string[] = []

  const idProblem = idShapeProblem(m.id)
  if (idProblem) out.push(`${p}${idProblem}`)

  if (m.schemaVersion !== SCHEMA_VERSION) {
    out.push(
      `${p}manifest schemaVersion: only ${SCHEMA_VERSION} is recognized, got ${JSON.stringify(m.schemaVersion)} ` +
        `(if the package format is out of step with the runtime, align the runtime first instead of forcing the install)`
    )
  }
  if (typeof m.sdkVersion !== 'string' || m.sdkVersion.trim() === '') {
    out.push(`${p}the manifest has no sdkVersion: put the SDK version this package was built against, e.g. "1.0.0"`)
  }
  for (const key of ['name', 'description'] as const) {
    const v = m[key]
    if (typeof v !== 'string' || v.trim() === '') {
      out.push(`${p}manifest ${key} must be a non-empty string, got ${JSON.stringify(v)}`)
    }
  }
  if (m.entry !== undefined && typeof m.entry !== 'string') {
    out.push(
      `${p}manifest entry: omitting it means ${DEFAULT_ENTRY}; if present it must be a string, got ${JSON.stringify(m.entry)}`
    )
  }
  if (typeof m.entry === 'string' && m.entry !== '' && !isInsidePackagePath(m.entry)) {
    out.push(`${p}manifest entry must be a package-relative path, got ${JSON.stringify(m.entry)}`)
  }
  for (const key of ['defaultWidth', 'defaultHeight'] as const) {
    const v = m[key]
    if (v !== undefined && (typeof v !== 'number' || !Number.isInteger(v) || v <= 0)) {
      out.push(`${p}manifest ${key} must be a positive integer of pixels, got ${JSON.stringify(v)}`)
    }
  }
  for (const key of REJECTED_KEYS) {
    if (key in m) {
      out.push(
        `${p}the manifest does not carry ${key}: the icon is the file at the package root ` +
          `(source ${ICON_NAME}, shell icon ${WINDOWS_ICON_NAME}), and display order is the runtime's sorting by name — neither is the app's to decide`
      )
    }
  }
  for (const key of Object.keys(m)) {
    if (!(ALLOWED_KEYS as readonly string[]).includes(key)) {
      out.push(`${p}the manifest has a key the runtime does not recognize: "${key}" (typo, or the package format is out of step with the runtime)`)
    }
  }
  return out
}

/**
 * 包根那层唯一的源图（PK-004）。只看根：条目名里没有斜杠的才算
 * （assets/icon.png 那种是应用自己的素材）。缺与格式不对各念一句人读的原因。
 *
 * "有多张"那条判据随格式收窄一起退场：源图的名字钉死成 `icon.png`，
 * 同一个目录里不可能出现第二份同名文件，从前那种 svg 与 png 并排的局面已经不存在。
 */
export function rootIconName(entryNames: readonly string[]): { name?: string; error?: string } {
  const root = entryNames.filter((n) => !n.includes('/'))
  const stale = root.filter((n) => RETIRED_ICON_PATTERN.test(n))
  if (stale.length > 0) {
    return {
      error:
        `the package carries an unrecognized source-image format: ${stale.join(', ')} — the source image is ${ICON_NAME} only ` +
        `(${WINDOWS_ICON_NAME} is the shell icon, not a source image)`
    }
  }
  if (!root.some((n) => ICON_PATTERN.test(n))) {
    return { error: `the package is missing its icon ${ICON_NAME}: the root source image is that one png` }
  }
  return { name: ICON_NAME }
}

/**
 * 清单点名的文件在不在包里（PK-004 落盘版）：入口与图标各念一句原话。
 *
 * 产包侧喂产物目录的文件名，注册侧喂归档条目名——同一份判据，两侧不可能说岔。
 * 后台不在这张判据表里：包根有没有 `backend.js` 是约定，有就有、没有就没有，清单无从点名。
 */
export function packageLayoutProblems(manifest: PackageManifest, entryNames: readonly string[], at = ''): string[] {
  const p = at ? `${at}: ` : ''
  const out: string[] = []
  if (!entryNames.includes(entryOf(manifest))) {
    out.push(`${p}the package has no entry file ${entryOf(manifest)} (manifest entry names it at the package root)`)
  }
  const icon = rootIconName(entryNames)
  if (icon.error) out.push(`${p}${icon.error}`)
  return out
}

/** PK-006：入口 html 里要扫的引用 */
const REFERENCE_PATTERN = /(?:src|href)\s*=\s*["']([^"']+)["']/g

/** 放行但不需要落在包内的引用前缀 */
const INLINE_PROTOCOLS = /^(data:|blob:)/i

/**
 * 入口文档的引用必须落在包内，一条都不许指到包外（PK-006）。
 *
 * 包要能在别人机器上离线跑起来：外部 URL、根绝对路径、越出包根的相对路径都点名；
 * `data:` / `blob:` 与锚点放行。
 */
export function referenceProblems(html: string): string[] {
  const out: string[] = []
  for (const matched of html.matchAll(REFERENCE_PATTERN)) {
    const ref = matched[1]
    if (ref === undefined) continue
    const value = ref.trim()
    if (value === '' || value.startsWith('#')) continue
    if (INLINE_PROTOCOLS.test(value)) continue
    if (/^\/\//.test(value)) {
      out.push(`the entry document has a protocol-relative external reference ${value}: the package must carry everything and cannot depend on the network`)
      continue
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
      out.push(`the entry document has an external reference ${value}: the package must carry everything and cannot depend on the network`)
      continue
    }
    if (value.startsWith('/')) {
      out.push(`the entry document has an absolute-path reference ${value}: it resolves against the drive, not the package — use a package-relative path`)
      continue
    }
    let depth = 0
    for (const segment of value.split('/')) {
      if (segment === '..') depth -= 1
      else if (segment !== '' && segment !== '.') depth += 1
      if (depth < 0) break
    }
    if (depth < 0) {
      out.push(`the entry document has a reference escaping the package root ${value}: package files may only reference each other inside the package`)
    }
  }
  return out
}
