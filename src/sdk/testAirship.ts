import { backendAbsent, needString } from '@airship/contract'
import type {
  AirshipBridge,
  AppApi,
  AppPaths,
  DroppedFile,
  NotifyOptions,
  ShellEvent,
  ShellEventListener,
  ThemeSnapshot,
  TrayState
} from '@airship/contract'

/**
 * runtime 的测试替身 —— 应用侧用例的地基，地位等同 wslc-desktop 里的 FakeWslcCli。
 *
 * 它按契约把 `window.airship` 装成一个内存里的小 runtime：
 *   - 拒绝措辞**直接从 @airship/contract 的 bridge.ts 取**（那条接口与它的措辞同处一份文件，是唯一的真源），
 *     所以身份不符这类场景里用户看到的那句话，在测试里就是真实界面里的那句；
 *   - 磁盘不在桥面上：文件与外部程序归应用随包自带的后端进程（Node 侧）。
 *     替身这边留一卷内存当"盘"（`vol` / `seed` / `text`），用例把它接进 `backend` 应答里，
 *     应用的渲染侧代码走的就是真机那条 `api.backend.invoke` 路；
 *   - 后端程序由 `backend` 那条替身应答，命令行与 payload 全记下来供断言，
 *     它主动推的事件经 `ctl.event` 走真实订阅通道。
 *
 * 它**不是**主进程的复刻：runtime 自己的规则（身份、路由）另有对真实模块跑的用例
 * （tests/runtime/*）。这里只求给应用一个可信的 runtime，让应用的册子能钉住"用户看得见什么"。
 *
 * 路径一律用正斜杠的假路径（`/fake/.airship/...`，与真布局同形状：家目录 = `~/.airship`），大小写敏感——
 * 真 runtime 在 Windows 上不区分大小写，但用例里的路径都由用例自己写出来，不存在歧义。
 */

const ROOT = '/fake/.airship'

type Content = string | Uint8Array

export interface TestOptions {
  id: string
  /** 预置文件：假路径 → 内容 */
  files?: Record<string, Content>
  /** 预置目录 */
  dirs?: string[]
  /** 对话框依次要"选中"的结果，一次一个 */
  picks?: Array<string[] | string | null>
  theme?: ThemeSnapshot
  /**
   * 假后端的应答：按 method 给值（可异步）。不装的话 invoke 会喊出来——
   * 缺什么要响亮，别把"没装后端"吞成"后端回了 undefined"。
   * ctl.event 模拟后端主动推事件（backend:event 只给本窗口，与 backendHost 同一条通道）。
   * 第四参数是给用例的替身本体：应用要把文件动词搬到后端，用例就拿这份 `vol` 当代盘。
   */
  backend?: (method: string, payload: unknown, ctl: BackendCtl, test: TestAirship) => unknown | Promise<unknown>
  /**
   * 拖放名 → 本机路径的对照表，喂给 files.pathFor：
   * 真 runtime 里这个名字由浏览器在 drop 事件里给（webUtils.getPathForFile），
   * 表里没有的就是空字符串——与"JS 自造的 File 没有盘上真身"同形。
   */
  dropPaths?: Record<string, string>
}

/** 用例模拟后端主动行为的把手 */
export interface BackendCtl {
  event(method: string, payload?: unknown): void
}

export class TestAirship implements AirshipBridge {
  readonly id: string

  /** 内存卷：用例的代盘，应用的渲染侧经 api.backend 那条应答读写它 */
  readonly vol = new Map<string, Content>()
  readonly dirSet = new Set<string>()

  /** 记录与断言用的账本 */
  readonly backendCalls: Array<{ method: string; payload: unknown }> = []
  readonly settingsLog: Array<['get' | 'set' | 'dump', string]> = []
  readonly notifications: NotifyOptions[] = []
  readonly logs: Array<{ level: 'info' | 'warn' | 'error'; message: string; detail?: unknown }> = []
  readonly windowCalls: string[] = []
  /** 应用交给标题栏中段的标题（null = 收回） */
  readonly windowTitles: Array<string | null> = []
  trayState: TrayState | null = null
  settingsStore: Record<string, unknown> = {}

  private readonly picks: Array<string[] | string | null>
  private readonly listeners = new Set<ShellEventListener>()
  private pickIndex = 0

  constructor(private readonly opts: TestOptions) {
    this.id = opts.id
    this.picks = [...(opts.picks ?? [])]
    for (const [p, c] of Object.entries(opts.files ?? {})) this.vol.set(p, c)
    for (const d of opts.dirs ?? []) this.dirSet.add(d)
    // 应用自己的目录天然存在（真 runtime 在启动时就建好了）
    for (const d of [this.dataDir, this.cacheDir]) this.dirSet.add(d)
  }

  /* ---------------- 测试侧的手脚 ---------------- */

  get dataDir(): string {
    return `${ROOT}/data/${this.id}`
  }

  get cacheDir(): string {
    return `${ROOT}/data/${this.id}/cache`
  }

  /** 直接往卷里写，不经任何闸门（造场景用） */
  seed(path: string, content: Content): void {
    this.vol.set(path, content)
  }

  text(path: string): string {
    const hit = this.vol.get(path)
    if (hit === undefined) throw new Error(`假卷里没有 ${path}`)
    return typeof hit === 'string' ? hit : Buffer.from(hit).toString('utf8')
  }

  /** 把事件推给应用（后端主动推的、托盘点击、窗口最大化…） */
  emit(event: ShellEvent): void {
    for (const fn of [...this.listeners]) fn(event)
  }

  private needString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.length === 0) throw new Error(needString(label, value))
    return value
  }

  /** 假路径归一：反斜杠换正斜杠、去掉尾斜杠 */
  static norm(p: string): string {
    return p.replace(/\\/g, '/').replace(/\/+$/, '')
  }

  /** 假路径的父目录 */
  static parentOf(p: string): string {
    const clean = TestAirship.norm(p)
    const i = clean.lastIndexOf('/')
    return i <= 0 ? '/' : clean.slice(0, i)
  }

  /** 假路径的文件名 */
  static baseOf(p: string): string {
    const clean = TestAirship.norm(p)
    return clean.slice(clean.lastIndexOf('/') + 1)
  }

  /* ---------------- 契约实现 ---------------- */

  /**
   * `on`/`paths`/`theme`/`setTheme` 写成箭头字段而不是类方法：
   * `get api()` 是 `{ ...this }`——原型方法不会被展开带走，
   * 应用从 `api.on(...)` 订事件时丢的就是这条通道。
   */
  readonly paths = async (): Promise<AppPaths> => ({
    data: this.dataDir,
    cache: this.cacheDir,
    root: ROOT,
    platform: 'win32',
    runtimeVersion: '0.0.0-test'
  })

  readonly theme = async (): Promise<ThemeSnapshot> => this.themeSnapshot()

  /**
   * 改本应用的主题档。窗口观感族，**不走 settings 面**——
   * 与主进程 theme:set 同一套规矩：写 'theme'/'lastResolved' 两个键，不广播。
   */
  readonly setTheme = async (mode: ThemeSnapshot['mode'], resolvedHint?: 'light' | 'dark'): Promise<ThemeSnapshot> => {
    this.needString(mode, 'mode')
    if (!['light', 'dark', 'system'].includes(mode)) throw new Error(`不认识的主题档：${mode}`)
    this.settingsStore['theme'] = { mode }
    const fallback = this.themeSnapshot().resolved
    const resolved =
      mode === 'system'
        ? resolvedHint === 'dark' || resolvedHint === 'light'
          ? resolvedHint
          : ((this.settingsStore['lastResolved'] as 'light' | 'dark' | undefined) ?? fallback)
        : mode
    this.settingsStore['lastResolved'] = resolved
    return { mode, resolved }
  }

  /** 与主进程 readThemeFor 同一套读法：先看设置里的档，没有才用预置 */
  private themeSnapshot(): ThemeSnapshot {
    const stored = this.settingsStore['theme'] as { mode?: ThemeSnapshot['mode'] } | undefined
    const mode = stored?.mode ?? this.opts.theme?.mode ?? 'system'
    const resolved =
      mode === 'system'
        ? ((this.settingsStore['lastResolved'] as 'light' | 'dark' | undefined) ?? this.opts.theme?.resolved ?? 'dark')
        : mode
    return { mode, resolved }
  }

  readonly settings = {
    get: async <T,>(key: string, fallback: T): Promise<T> => {
      this.settingsLog.push(['get', key])
      const hit = this.settingsStore[key]
      return hit === undefined ? fallback : (hit as T)
    },
    set: async <T,>(key: string, value: T): Promise<void> => {
      this.needString(key, 'key')
      this.settingsLog.push(['set', key])
      if (value === undefined) delete this.settingsStore[key]
      else this.settingsStore[key] = value
    },
    dump: async (): Promise<Record<string, unknown>> => {
      this.settingsLog.push(['dump', '-'])
      return { ...this.settingsStore }
    }
  }

  readonly dialog = {
    openFiles: async (): Promise<string[] | null> => {
      const hit = this.nextPick()
      if (hit === null) return null
      return Array.isArray(hit) ? hit : [hit]
    },
    openDirectory: async (): Promise<string | null> => {
      const hit = this.nextPick()
      return Array.isArray(hit) ? (hit[0] ?? null) : hit
    },
    saveFile: async (): Promise<string | null> => {
      const hit = this.nextPick()
      return Array.isArray(hit) ? (hit[0] ?? null) : hit
    }
  }

  readonly files = {
    pathFor: (file: DroppedFile): string => this.opts.dropPaths?.[file.name] ?? ''
  }

  readonly backend = {
    invoke: async <T,>(method: string, payload?: unknown): Promise<T> => {
      const m = this.needString(method, 'method')
      // 与真机同判据：有没有后端看"包"——替身里 options.backend 没装就等于包里没有 backend.js
      if (!this.opts.backend) throw new Error(backendAbsent(this.id))
      this.backendCalls.push({ method: m, payload })
      const ctl: BackendCtl = {
        event: (em, ep) => this.emit({ kind: 'backend:event', method: em, payload: ep })
      }
      return (await this.opts.backend(m, payload, ctl, this)) as T
    }
  }

  readonly tray = {
    set: async (state: TrayState): Promise<void> => {
      this.trayState = state
    },
    clear: async (): Promise<void> => {
      this.trayState = null
    }
  }

  readonly notify = {
    show: async (options: NotifyOptions): Promise<void> => {
      this.notifications.push(options)
    }
  }

  readonly log = {
    info: async (message: string, detail?: unknown): Promise<void> => {
      this.logs.push({ level: 'info', message, detail })
    },
    warn: async (message: string, detail?: unknown): Promise<void> => {
      this.logs.push({ level: 'warn', message, detail })
    },
    error: async (message: string, detail?: unknown): Promise<void> => {
      this.logs.push({ level: 'error', message, detail })
    }
  }

  readonly window = {
    minimize: async (): Promise<void> => {
      this.windowCalls.push('minimize')
    },
    toggleMaximize: async (): Promise<void> => {
      this.windowCalls.push('toggleMaximize')
    },
    close: async (): Promise<void> => {
      this.windowCalls.push('close')
    },
    isMaximized: async (): Promise<boolean> => false,
    setTitle: async (title: string | null): Promise<void> => {
      this.windowTitles.push(title)
    }
  }

  readonly on = (listener: ShellEventListener): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 装配成应用真正拿到的 AppApi */
  get api(): AppApi {
    return { ...this, id: this.id }
  }

  private nextPick(): string[] | string | null {
    const hit = this.picks[this.pickIndex++]
    return hit === undefined ? null : hit
  }
}
