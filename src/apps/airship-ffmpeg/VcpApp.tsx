import { useCallback, useEffect, useReducer, useRef, useState, type JSX } from 'react'
import type { AppApi } from '@airship/contract'
import { useAppAutotest } from '@airship/sdk'
import { markPerf } from '@airship/sdk'
import { Help } from './HelpTip'
import { ACODECS, VCODECS } from './help'
import { build, checks, display, levelReason, scaleSwitchReason, swapExt, syncOutPath, usableLevels, type Fix, type Note } from './command'
import {
  buildBatchSpec,
  detailText,
  forTarget,
  fromState,
  JobQueue,
  statusText,
  uniquePath,
  type JobSpec
} from './jobs'
import { parseProbe, subSnippet } from './probe'
import { decodeText } from '@airship/textdecode'
import { copyFile, listDir, readHead, removeFile, statFile } from './fileBridge'
import { Runner } from './runner'
import {
  createState,
  human,
  isBitmapSub,
  isCover,
  mainVideo,
  subKey,
  subTitle,
  type AppState,
  type ProbeInfo,
  type ScaleLevel,
  type StreamInfo,
  type SubRef
} from './state'
import './airship-ffmpeg.css'

/**
 * vcp —— FFmpeg 编排台，桌面版。
 *
 * 与 Avalonia 版的差别：
 *   - 界面从 XAML 换成 React，布局改成"左配置 / 右队列"两栏，宽屏下不用滚来滚去。
 *   - ffmpeg 由应用随包自带的后端进程去发现和拉起（`backend.ts`），渲染侧只剩 `api.backend.invoke`。
 *   - 临时字幕落在应用 cache 目录，不再用系统 %TEMP%，卸载/清缓存就干净了。
 *   - 文件浏览从自绘目录树换成系统对话框挑文件，路径之外的读写交给随包自带的后端，
 *     少一整棵树的代码，代价是不能在界面里翻目录——这点是退步，认。
 */
export default function VcpApp({ api }: { api: AppApi }): JSX.Element {
  const stateRef = useRef<AppState>(createState())
  const [, bump] = useReducer((x: number) => x + 1, 0)
  const mut = useCallback(
    (fn: (s: AppState) => void) => {
      const st = stateRef.current
      const containerBefore = st.out.container
      fn(st)
      // 输出名跟着配置走，规则写在 command.ts 的 syncOutPath 里，界面上不另写一份
      syncOutPath(st, containerBefore)
      bump()
    },
    []
  )

  const queueRef = useRef<JobQueue | null>(null)
  if (!queueRef.current) queueRef.current = new JobQueue()
  const queue = queueRef.current

  const runnerRef = useRef<Runner | null>(null)
  if (!runnerRef.current) {
    runnerRef.current = new Runner({
      api,
      queue,
      onChange: () => bump(),
      onFinished: (j) => {
        for (const f of j.tempFiles) {
          void removeFile(api, f).catch(() => undefined)
        }
        j.tempFiles = []
      }
    })
  }
  const runner = runnerRef.current

  const [ffmpegReady, setFfmpegReady] = useState<boolean | null>(null)
  const [probing, setProbing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [outStat, setOutStat] = useState<{ size: number } | null>(null)
  const [subPreviews, setSubPreviews] = useState<Record<string, string>>({})
  const [copied, setCopied] = useState(false)
  const [cacheDir, setCacheDir] = useState<string>('')

  useEffect(() => {
    let alive = true
    void runner.init().then((exe) => alive && setFfmpegReady(exe !== null))
    void api.paths().then((p) => alive && setCacheDir(p.cache))
    runner.attach()
    return () => {
      alive = false
      runner.detach()
    }
  }, [api, runner])

  const s = stateRef.current

  /* ---------- 输出路径存在性（给 checks 用） ---------- */
  useEffect(() => {
    const path = s.out.path
    if (!path) {
      setOutStat(null)
      return
    }
    let alive = true
    statFile(api, path)
      .then((st) => alive && setOutStat(st && !st.isDirectory ? { size: st.size } : null))
      .catch(() => alive && setOutStat(null))
    return () => {
      alive = false
    }
  }, [api, s.out.path])

  // 状态存在可变的 ref 里，identity 一直不变，所以这里**不能**用 useMemo 缓存：
  // 缓存的那一份永远停在"还没打开视频"，改了任何开关检查栏都不跟着更新。
  const notes: Note[] = checks(s, outStat)

  /* ---------- 探测 ---------- */

  const probeFile = useCallback(
    async (path: string): Promise<ProbeInfo> => {
      const exe = await runner.init()
      if (!exe) throw new Error('没找到 ffmpeg')
      const stat = await statFile(api, path)
      if (!stat) throw new Error(`读不到文件：${path}`)
      const res = await runner.run(['-hide_banner', '-i', path])
      const name = path.split(/[\\/]/).pop() ?? path
      const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
      const dir = slash >= 0 ? path.slice(0, slash) : ''
      return parseProbe(res.stderr, { path, name, dir, size: stat.size })
    },
    [api, runner]
  )

  const autoSelect = (probe: ProbeInfo): void => {
    mut((st) => {
      st.probe = probe
      st.extSubs = []
      st.extracted = {}
      const video = probe.streams.find((x) => x.type === 'video' && !isCover(x))
      st.keep.videoRel = video?.rel ?? null
      const audios = probe.streams.filter((x) => x.type === 'audio')
      const defAudio = audios.find((x) => x.isDefault) ?? audios[0]
      st.keep.audioRels = defAudio ? [defAudio.rel] : []
      st.keep.subs = []
      st.out.pathTouched = false
      // 换源之后档位可能变成放大：自己落到还能用的那一档，一档都不剩就关掉缩放
      const usable = usableLevels(video?.h ?? 0)
      if (!usable.includes(st.scale.p)) st.scale.p = usable[usable.length - 1] ?? st.scale.p
      st.scale.on = st.scale.on && usable.length > 0
    })
  }

  const openVideo = async (): Promise<void> => {
    setProbing(true)
    setError(null)
    try {
      const picked = await api.dialog.openFiles({
        title: '选择视频',
        filters: [
          {
            name: '媒体',
            extensions: [
              'mp4', 'mkv', 'mov', 'avi', 'webm', 'ts', 'm2ts', 'flv', 'wmv', 'mpg', 'mpeg', 'm4v', 'mts',
              'mp3', 'm4a', 'aac', 'flac', 'wav', 'opus', 'wma', 'ac3'
            ]
          },
          { name: '所有文件', extensions: ['*'] }
        ]
      })
      if (!picked || picked.length === 0) return
      const probe = await probeFile(picked[0]!)
      autoSelect(probe)
      void loadSubPreviews(probe)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setProbing(false)
    }
  }

  /* ---------- 字幕预览（认轨用） ---------- */

  const loadSubPreviews = async (probe: ProbeInfo): Promise<void> => {
    const exe = await runner.init()
    if (!exe) return
    const map: Record<string, string> = {}
    for (const stream of probe.streams.filter((x) => x.type === 'subtitle')) {
      if (isBitmapSub(stream)) {
        map[`s${stream.rel}`] = '（图形字幕，只能原样复制）'
        continue
      }
      const res = await runner
        .run([
          '-hide_banner', '-loglevel', 'error', '-i', probe.path,
          '-map', `0:s:${stream.rel}`, '-t', '60', '-f', 'srt', '-'
        ])
        .catch(() => null)
      if (res && res.code === 0) map[`s${stream.rel}`] = subSnippet(res.stdout)
    }
    setSubPreviews((prev) => ({ ...prev, ...map }))
  }

  const addExtSub = async (): Promise<void> => {
    const picked = await api.dialog.openFiles({
      title: '选择外挂字幕',
      filters: [{ name: '字幕', extensions: ['srt', 'ass', 'ssa', 'vtt'] }]
    })
    if (!picked) return
    mut((st) => {
      for (const path of picked) {
        const extId = st.extSubs.length
        st.extSubs.push({ embedded: false, rel: 0, extId, path, name: '' })
      }
    })
    // 外挂字幕直接读文件头预览，不必再开一次 ffmpeg
    const map: Record<string, string> = {}
    for (let i = 0; i < picked.length; i++) {
      const bytes = await readHead(api, picked[i]!).catch(() => null)
      if (bytes) map[`e${s.extSubs.length + i}`] = subSnippet(decodeText(bytes))
    }
    setSubPreviews((prev) => ({ ...prev, ...map }))
  }

  /* ---------- 抽内嵌字幕（烧入前需要落成文件） ---------- */

  const extractSub = useCallback(
    async (rel: number): Promise<string | null> => {
      const probe = stateRef.current.probe
      const exe = await runner.init()
      if (!probe || !exe || !cacheDir) return null
      const key = `s${rel}`
      const dest = `${cacheDir}/fcb_sub_${Date.now()}_${rel}.srt`
      const res = await runner.run([
        '-y', '-hide_banner', '-loglevel', 'error', '-i', probe.path, '-map', `0:s:${rel}`, dest
      ])
      if (res.code === 0) {
        mut((st) => {
          st.extracted[key] = dest
        })
        return dest
      }
      setError('抽取字幕失败（该字幕轨可能不是文本字幕，例如 hdmv_pgs / dvd_subtitle 无法烧入）')
      return null
    },
    [api, cacheDir, mut, runner]
  )

  /* ---------- 提交 ---------- */

  const submit = async (): Promise<void> => {
    setError(null)
    const st = stateRef.current

    // 烧入的内嵌字幕：先抽出来，再给本任务复制一份独占副本
    const mine: Record<string, string> = {}
    const burn = st.keep.subMode === 'burn' ? st.keep.subs.filter((x) => x.embedded) : []
    for (const sub of burn) {
      const key = subKey(sub)
      let shared = st.extracted[key]
      if (!shared) shared = (await extractSub(sub.rel)) ?? undefined
      if (!shared) return
      const dest = `${cacheDir}/fcb_job_${Date.now()}_${key}.srt`
      await copyFile(api, shared, dest)
      mine[key] = dest
    }

    const { spec, error: err } = fromState(st, queue, mine)
    if (!spec) {
      setError(err)
      return
    }
    queue.enqueue(spec)
    bump()
    void runner.pump()
  }

  /** 把一个目标文件按当前配置冻结成任务入队；返回这条的说明（没配上的流等） */
  const enqueueForTarget = async (path: string): Promise<string> => {
    const target = await probeFile(path)
    const cfg = stateRef.current
    const { state: batchState, notes: batchNotes, extractRequests } = forTarget(cfg, target, queue)

    // 烧入字幕要按目标文件重新抽一份，抽不到就退化成"这条不带字幕"
    const extracted: Record<string, string> = {}
    for (const req of extractRequests) {
      const exe = await runner.init()
      if (!exe) continue
      const dest = `${cacheDir}/${req.destName}`
      const res = await runner.run([
        '-y', '-hide_banner', '-loglevel', 'error', '-i', target.path, '-map', `0:s:${req.rel}`, dest
      ])
      if (res.code === 0) extracted[req.key] = dest
      else batchNotes.push('字幕抽取失败，这个任务不带字幕')
    }

    const outPath = uniquePath(batchState.out.path, queue.liveOutPaths)
    const spec = buildBatchSpec(
      batchState,
      extracted,
      outPath,
      [...new Set(batchNotes)].join('；'),
      target.duration,
      target.name
    )
    queue.enqueue(spec)
    return spec.note
  }

  const batchAdd = async (): Promise<void> => {
    setError(null)
    setProbing(true)
    try {
      const picked = await api.dialog.openFiles({
        title: '批量：选择要套用当前配置的视频',
        multiple: true,
        filters: [{ name: '媒体', extensions: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'ts', 'm2ts'] }]
      })
      if (!picked) return

      for (const path of picked) await enqueueForTarget(path)
      bump()
      void runner.pump()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setProbing(false)
    }
  }

  /* ---------- 校验的一键修 ---------- */

  const applyFix = (fix: Fix): void => {
    mut((st) => {
      switch (fix.kind) {
        case 'vcodec':
          st.out.vcodec = fix.value
          break
        case 'acodec':
          st.out.acodec = fix.value
          break
        case 'scale-level':
          if (fix.value === 0) st.scale.on = false
          else {
            st.scale.on = true
            st.scale.p = fix.value
          }
          break
        case 'container':
          // 只换容器：名字交给 mut 那一条规矩去收拾（没手敲过重算，手敲过换后缀）
          st.out.container = fix.value
          break
        case 'submode-soft':
          st.keep.subMode = 'soft'
          break
        case 'out-ext':
          st.out.path = swapExt(st.out.path, st.out.container)
          break
        case 'out-rename': {
          st.out.pathTouched = true
          const p = st.out.path
          const slash = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
          const dir = slash >= 0 ? p.slice(0, slash + 1) : ''
          const base = slash >= 0 ? p.slice(slash + 1) : p
          const dot = base.lastIndexOf('.')
          const stem = dot > 0 ? base.slice(0, dot) : base
          const ext = dot > 0 ? base.slice(dot) : ''
          st.out.path = `${dir}${stem}_new${ext}`
          break
        }
      }
    })
  }

  /* ---------- 截图模式自动化：真视频验证 ---------- */

  useAppAutotest(
    'airship-ffmpeg',
    async (path) => {
      const st = await statFile(api, path)

      // 传目录 = 批量演练：第一个当基准探测，其余按当前配置套用入队。
      // 这里刻意不 pump()：验证的是"流重选、撞名改名、说明写进 note"，
      // 不是再花几十秒真编码——真编码由 e2e 测试覆盖。
      if (st?.isDirectory) {
        const names = await listDir(api, path)
        const sep = path.includes('\\') && !path.includes('/') ? '\\' : '/'
        const media = (names ?? [])
          .filter((n) => /\.(mp4|mkv|mov|webm|avi|ts|m2ts)$/i.test(n))
          .map((n) => `${path.replace(/[\\/]+$/, '')}${sep}${n}`)
        if (media.length < 2) throw new Error(`目录里媒体文件不足两个：${media.length}`)

        const base = media[0]!
        const probe = await probeFile(base)
        autoSelect(probe)
        mut((st) => void (st.scale.on = true))

        for (const target of media.slice(1)) await enqueueForTarget(target)
        bump()
        markPerf(`批量入队 ${media.length - 1} 个`)
        return
      }

      const probe = await probeFile(path)
      autoSelect(probe)
      markPerf('探测完成（ffmpeg -i 解析）')
    },
    setError
  )

  /* ---------- 渲染 ---------- */

  const probe = s.probe
  const videos = probe?.streams.filter((x) => x.type === 'video') ?? []
  const audios = probe?.streams.filter((x) => x.type === 'audio') ?? []
  const subs = probe?.streams.filter((x) => x.type === 'subtitle') ?? []
  const args = build(s)
  const cmd = display(args)
  const hasErrors = notes.some((n) => n.level === 'error')

  return (
    <div className="vcp">
      <header className="vcp__top">
        <button type="button" className="btn btn--primary" disabled={probing} onClick={() => void openVideo()}>
          {probing ? '探测中…' : '打开视频'}
        </button>
        <button type="button" className="btn" disabled={!probe || probing} onClick={() => void batchAdd()}>
          批量套用
        </button>
        {probe ? (
          <div className="vcp__src">
            <span className="vcp__src-name" title={probe.path}>{probe.name}</span>
            <span className="hint">
              {probe.durationText} · {probe.format} · {probe.bitrate} kb/s · {human(probe.size)} ·{' '}
              {probe.streams.length} 条流
            </span>
          </div>
        ) : (
          <span className="hint">还没打开视频</span>
        )}
        <span className="spacer" />
        {ffmpegReady === false && <span className="chip chip--bad">ffmpeg 不可用</span>}
        {ffmpegReady === true && <span className="chip chip--ok">ffmpeg 就绪</span>}
      </header>

      {error && <div className="vcp__error">{error}</div>}

      <div className="vcp__body">
        <div className="vcp__left">
          {/* 选流 */}
          <section className="card">
            <h2 className="card__title">保留哪些流</h2>
            {!probe ? (
              <p className="hint">打开视频后在这里选视频 / 音频 / 字幕轨。</p>
            ) : (
              <div className="vcp__streams">
                <div className="vcp__stream-group">
                  <div className="vcp__stream-head">
                    <span className="vcp__stream-label">视频</span>
                    <Help k="video" />
                  </div>
                  <div className="row row--wrap">
                    {videos.map((v) => (
                      <label key={`v${v.rel}`} className="vcp__pick">
                        <input
                          type="radio"
                          name="vcp-video"
                          checked={s.keep.videoRel === v.rel}
                          onChange={() =>
                            mut((st) => void (st.keep.videoRel = v.rel))
                          }
                        />
                        <span>
                          v:{v.rel} {v.codec} {v.w}x{v.h} {v.fps ? `${v.fps}fps` : ''}
                          {isCover(v) ? '（封面）' : ''}
                        </span>
                      </label>
                    ))}
                    <label className="vcp__pick">
                      <input
                        type="radio"
                        name="vcp-video"
                        checked={s.keep.videoRel === null}
                        onChange={() => mut((st) => void (st.keep.videoRel = null))}
                      />
                      <span>不要视频</span>
                    </label>
                  </div>
                </div>

                <div className="vcp__stream-group">
                  <div className="vcp__stream-head">
                    <span className="vcp__stream-label">音频</span>
                    <Help k="audio" />
                  </div>
                  <div className="row row--wrap">
                    {audios.map((a) => (
                      <label key={`a${a.rel}`} className="vcp__pick">
                        <input
                          type="checkbox"
                          checked={s.keep.audioRels.includes(a.rel)}
                          onChange={() =>
                            mut((st) => {
                              const i = st.keep.audioRels.indexOf(a.rel)
                              if (i >= 0) st.keep.audioRels.splice(i, 1)
                              else st.keep.audioRels.push(a.rel)
                            })
                          }
                        />
                        <span>
                          a:{a.rel} {a.codec} {a.lang} {a.channels}ch {a.isDefault ? '(default)' : ''}
                        </span>
                      </label>
                    ))}
                    {audios.length === 0 && <span className="hint">没有音频轨</span>}
                  </div>
                </div>

                <div className="vcp__stream-group">
                  <div className="vcp__stream-head">
                    <span className="vcp__stream-label">字幕</span>
                    <Help k="sub" />
                  </div>
                  <div className="row row--wrap">
                    {subs.map((sub) => (
                      <label key={`s${sub.rel}`} className="vcp__pick">
                        <input
                          type="checkbox"
                          checked={s.keep.subs.some((x) => x.embedded && x.rel === sub.rel)}
                          onChange={() => toggleSub(sub, true)}
                        />
                        <span title={subPreviews[`s${sub.rel}`] ?? ''}>
                          s:{sub.rel} {sub.codec} {sub.lang || sub.title || '未命名'}
                          {isBitmapSub(sub) ? '（图形）' : ''}
                        </span>
                      </label>
                    ))}
                    {s.extSubs.map((e) => (
                      <label key={`e${e.extId}`} className="vcp__pick">
                        <input
                          type="checkbox"
                          checked={s.keep.subs.some((x) => !x.embedded && x.extId === e.extId)}
                          onChange={() => toggleSub(e, false)}
                        />
                        <span title={subPreviews[`e${e.extId}`] ?? ''}>外:{e.extId} {subTitle(e)}</span>
                      </label>
                    ))}
                    <button type="button" className="btn btn--ghost" onClick={() => void addExtSub()}>
                      + 外挂字幕
                    </button>
                  </div>
                  <div className="row" style={{ marginTop: 8 }}>
                    <span className="hint">字幕方式</span>
                    <Help k="submode" />
                    <label className="vcp__pick">
                      <input
                        type="radio"
                        name="vcp-submode"
                        checked={s.keep.subMode === 'soft'}
                        onChange={() => mut((st) => void (st.keep.subMode = 'soft'))}
                      />
                      <span>软字幕（封装进容器）</span>
                    </label>
                    <label className="vcp__pick">
                      <input
                        type="radio"
                        name="vcp-submode"
                        checked={s.keep.subMode === 'burn'}
                        onChange={() => mut((st) => void (st.keep.subMode = 'burn'))}
                      />
                      <span>烧进画面</span>
                    </label>
                  </div>
                </div>
              </div>
            )}
          </section>

          <ProcessPanel s={s} mut={mut} />
          <OutputPanel s={s} mut={mut} api={api} />

          <section className="card">
            <h2 className="card__title">检查</h2>
            {notes.length === 0 ? (
              <p className="hint">没发现问题。</p>
            ) : (
              <ul className="vcp__notes">
                {notes.map((noteItem, i) => (
                  <li key={i} className={`vcp__note vcp__note--${noteItem.level}`}>
                    <span className="vcp__note-msg">{noteItem.msg}</span>
                    {noteItem.fix && (
                      <button type="button" className="btn btn--ghost" onClick={() => applyFix(noteItem.fix!)}>
                        {noteItem.fixLabel}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card">
            <h2 className="card__title">命令</h2>
            <pre className="vcp__cmd selectable">{cmd}</pre>
            <div className="row" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void navigator.clipboard?.writeText(cmd)
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1500)
                }}
              >
                {copied ? '已复制' : '复制命令'}
              </button>
              <button type="button" className="btn btn--primary" disabled={!probe || hasErrors} onClick={() => void submit()}>
                提交任务
              </button>
            </div>
          </section>
        </div>

        <aside className="vcp__right">
          <div className="row">
            <span className="vcp__queue-summary">{queue.summary}</span>
            <span className="spacer" />
            <button type="button" className="btn btn--ghost" onClick={() => runner.stopAll()}>
              全部停止
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                queue.clearFinished()
                bump()
              }}
            >
              清掉完成
            </button>
          </div>
          <div className="vcp__queue">
            {queue.jobs.length === 0 ? (
              <p className="hint">队列是空的。</p>
            ) : (
              queue.jobs.map((j) => (
                <JobRow key={j.id} j={j} onKill={() => runner.kill(j)} onRemove={() => { queue.remove(j); bump() }} />
              ))
            )}
          </div>
        </aside>
      </div>
    </div>
  )

  function toggleSub(item: StreamInfo | SubRef, embedded: boolean): void {
    mut((st) => {
      if (embedded) {
        const stream = item as StreamInfo
        const i = st.keep.subs.findIndex((x) => x.embedded && x.rel === stream.rel)
        if (i >= 0) st.keep.subs.splice(i, 1)
        else
          st.keep.subs.push({
            embedded: true,
            rel: stream.rel,
            extId: 0,
            path: '',
            name: stream.title || stream.lang
          })
      } else {
        const ref = item as SubRef
        const i = st.keep.subs.findIndex((x) => !x.embedded && x.extId === ref.extId)
        if (i >= 0) st.keep.subs.splice(i, 1)
        else st.keep.subs.push(ref)
      }
    })
  }
}

/* ================= 子面板 ================= */

interface PanelProps {
  s: AppState
  mut: (fn: (s: AppState) => void) => void
}

/**
 * 一颗档位键：写着 1080p 或 2160p，选中那档亮着。
 * 比源还高的那一档是放大，灰掉，原因就挂在悬停与无障碍名称上（灰掉与选中念的是同一份文案）。
 */
function LevelKey({ s, mut, p }: PanelProps & { p: ScaleLevel }): JSX.Element {
  const srcH = mainVideo(s)?.h ?? 0
  const why = levelReason(p, s.probe, srcH)
  return (
    <button
      type="button"
      className={`vcp__level${s.scale.p === p ? ' vcp__level--on' : ''}`}
      data-test={`缩放档位-${p}`}
      disabled={p > srcH}
      title={why}
      aria-label={why}
      onClick={() => mut((st) => void (st.scale.p = p))}
    >
      {p}p
    </button>
  )
}

function ProcessPanel({ s, mut }: PanelProps): JSX.Element {
  const srcH = mainVideo(s)?.h ?? 0
  // 两档都比源高时整条无处可用：灰掉的应该是开关，而不是留两颗灰键等用户去试
  const noLevel = usableLevels(srcH).length === 0

  return (
    <section className="card">
      <h2 className="card__title">处理链</h2>
      <div className="field-grid">
        <div className="field-label">
          <label>缩放</label>
          <Help k="scale" />
        </div>
        <div className="row">
          <Toggle
            on={s.scale.on}
            onChange={(v) => mut((st) => void (st.scale.on = v))}
            disabled={noLevel}
            disabledHint={scaleSwitchReason(s.probe, srcH)}
          />
          {s.scale.on && (
            <>
              <LevelKey s={s} mut={mut} p={1080} />
              <LevelKey s={s} mut={mut} p={2160} />
            </>
          )}
        </div>

        <div className="field-label">
          <label>补边</label>
          <Help k="pad" />
        </div>
        <div className="row">
          <Toggle on={s.pad.on} onChange={(v) => mut((st) => void (st.pad.on = v))} />
          {s.pad.on && (
            <>
              <input className="input vcp__num" type="number" value={s.pad.w} onChange={(e) => mut((st) => void (st.pad.w = Number(e.target.value)))} />
              <span className="hint">×</span>
              <input className="input vcp__num" type="number" value={s.pad.h} onChange={(e) => mut((st) => void (st.pad.h = Number(e.target.value)))} />
            </>
          )}
        </div>

        <div className="field-label">
          <label>帧率</label>
          <Help k="fps" />
        </div>
        <div className="row">
          <Toggle on={s.fps.on} onChange={(v) => mut((st) => void (st.fps.on = v))} />
          {s.fps.on && (
            <input className="input vcp__num" type="number" value={s.fps.v} onChange={(e) => mut((st) => void (st.fps.v = Number(e.target.value)))} />
          )}
        </div>

        <div className="field-label">
          <label>裁剪</label>
          <Help k="trim" />
        </div>
        <div className="row">
          <Toggle on={s.trim.on} onChange={(v) => mut((st) => void (st.trim.on = v))} />
          {s.trim.on && (
            <>
              <input className="input vcp__time" placeholder="开始 00:01:00" value={s.trim.ss} onChange={(e) => mut((st) => void (st.trim.ss = e.target.value))} />
              <span className="hint">→</span>
              <input className="input vcp__time" placeholder="结束 00:02:30" value={s.trim.to} onChange={(e) => mut((st) => void (st.trim.to = e.target.value))} />
              <label className="vcp__pick">
                <input type="checkbox" checked={s.trim.fast} onChange={(e) => mut((st) => void (st.trim.fast = e.target.checked))} />
                <span>快速定位</span>
              </label>
            </>
          )}
        </div>

        <div className="field-label">
          <label>色彩</label>
          <Help k="eq" />
        </div>
        <div className="row">
          <Toggle on={s.eq.on} onChange={(v) => mut((st) => void (st.eq.on = v))} />
          {s.eq.on && (
            <>
              <span className="hint">亮</span>
              <input className="input vcp__num" type="number" step="0.05" value={s.eq.b} onChange={(e) => mut((st) => void (st.eq.b = Number(e.target.value)))} />
              <span className="hint">对比</span>
              <input className="input vcp__num" type="number" step="0.05" value={s.eq.c} onChange={(e) => mut((st) => void (st.eq.c = Number(e.target.value)))} />
              <span className="hint">饱和</span>
              <input className="input vcp__num" type="number" step="0.05" value={s.eq.s} onChange={(e) => mut((st) => void (st.eq.s = Number(e.target.value)))} />
            </>
          )}
        </div>

        <div className="field-label">
          <label>音量</label>
          <Help k="vol" />
        </div>
        <div className="row">
          <Toggle on={s.vol.on} onChange={(v) => mut((st) => void (st.vol.on = v))} />
          {s.vol.on && (
            <>
              <input className="input vcp__num" type="number" step="0.1" value={s.vol.v} onChange={(e) => mut((st) => void (st.vol.v = Number(e.target.value)))} />
              <span className="hint">倍</span>
            </>
          )}
        </div>

        <div className="field-label">
          <label>响度归一</label>
          <Help k="loud" />
        </div>
        <Toggle on={s.loud.on} onChange={(v) => mut((st) => void (st.loud.on = v))} />

        <div className="field-label">
          <label>文字水印</label>
          <Help k="text" />
        </div>
        <div className="row">
          <Toggle on={s.text.on} onChange={(v) => mut((st) => void (st.text.on = v))} />
          {s.text.on && (
            <>
              <input className="input" value={s.text.t} onChange={(e) => mut((st) => void (st.text.t = e.target.value))} />
              <input className="input vcp__num" type="number" value={s.text.size} onChange={(e) => mut((st) => void (st.text.size = Number(e.target.value)))} />
              <select className="select" value={s.text.pos} onChange={(e) => mut((st) => void (st.text.pos = e.target.value))}>
                {['右下', '左下', '右上', '左上'].map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

function OutputPanel({ s, mut, api }: PanelProps & { api: AppApi }): JSX.Element {
  const o = s.out
  return (
    <section className="card">
      <h2 className="card__title">输出</h2>
      <div className="field-grid">
        <div className="field-label">
          <label>容器</label>
          <Help k="container" />
        </div>
        <select
          className="select"
          value={o.container}
          onChange={(e) =>
            mut((st) => void (st.out.container = e.target.value))
          }
        >
          {['mp4', 'mkv', 'mov', 'webm'].map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>

        <div className="field-label">
          <label>视频编码</label>
          <Help k="vcodec" />
        </div>
        <select className="select" value={o.vcodec} onChange={(e) => mut((st) => void (st.out.vcodec = e.target.value))}>
          {VCODECS.map((c) => (
            <option key={c.v} value={c.v}>{`${c.v} · ${c.note}`}</option>
          ))}
        </select>

        <div className="field-label">
          <label>质量 / 速度</label>
          <Help k="crf" />
        </div>
        <div className="row">
          <span className="hint">CRF</span>
          <input className="input vcp__num" value={o.crf} onChange={(e) => mut((st) => void (st.out.crf = e.target.value))} />
          <select className="select" value={o.preset} onChange={(e) => mut((st) => void (st.out.preset = e.target.value))}>
            {['ultrafast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'].map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </div>

        <div className="field-label">
          <label>音频</label>
          <Help k="acodec" />
        </div>
        <div className="row">
          <select className="select" value={o.acodec} onChange={(e) => mut((st) => void (st.out.acodec = e.target.value))}>
            {ACODECS.map((c) => (
              <option key={c.v} value={c.v}>{`${c.v} · ${c.note}`}</option>
            ))}
          </select>
          <input className="input vcp__num" value={o.abitrate} onChange={(e) => mut((st) => void (st.out.abitrate = e.target.value))} />
        </div>

        <label>选项</label>
        <div className="row">
          <label className="vcp__pick">
            <input type="checkbox" checked={o.faststart} onChange={(e) => mut((st) => void (st.out.faststart = e.target.checked))} />
            <span>faststart</span>
          </label>
          <Help k="faststart" />
          <label className="vcp__pick">
            <input type="checkbox" checked={o.pixFmt} onChange={(e) => mut((st) => void (st.out.pixFmt = e.target.checked))} />
            <span>yuv420p</span>
          </label>
          <Help k="pixfmt" />
        </div>

        <div className="field-label">
          <label>附加参数</label>
          <Help k="extra" />
        </div>
        <input className="input mono" placeholder="原样追加到命令末尾" value={o.extra} onChange={(e) => mut((st) => void (st.out.extra = e.target.value))} />

        <div className="field-label">
          <label>输出到</label>
          <Help k="outpath" />
        </div>
        <div className="row">
          <input
            className="input vcp__path"
            value={o.path}
            onChange={(e) =>
              mut((st) => {
                st.out.path = e.target.value
                st.out.pathTouched = true
              })
            }
          />
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const target = await api.dialog.saveFile({
                title: '输出到',
                defaultPath: o.path || undefined,
                filters: [{ name: '视频', extensions: [o.container] }]
              })
              if (target)
                mut((st) => {
                  st.out.path = target
                  st.out.pathTouched = true
                })
            }}
          >
            另存为
          </button>
        </div>
      </div>
    </section>
  )
}

function Toggle({
  on,
  onChange,
  disabled,
  disabledHint
}: {
  on: boolean
  onChange: (v: boolean) => void
  /** 这一整条处理链对这个源无处可用时，开关自己灰掉；原因写在悬停与无障碍名称上 */
  disabled?: boolean
  disabledHint?: string
}): JSX.Element {
  return (
    <button
      type="button"
      className={`vcp__toggle${on ? ' vcp__toggle--on' : ''}`}
      disabled={disabled}
      title={disabled ? disabledHint : undefined}
      aria-label={disabled ? disabledHint : undefined}
      onClick={() => onChange(!on)}
    >
      <span className="vcp__toggle-knob" />
    </button>
  )
}

function JobRow({ j, onKill, onRemove }: { j: JobSpec; onKill(): void; onRemove(): void }): JSX.Element {
  return (
    <div className={`vcp__job vcp__job--${j.state}`}>
      <div className="vcp__job-head">
        <span className="vcp__job-no">#{j.no}</span>
        <span className="vcp__job-title" title={j.outPath}>{j.title}</span>
        <span className={`vcp__job-state vcp__job-state--${j.state}`}>{statusText(j)}</span>
      </div>
      {j.state === 'running' && (
        <div className="vcp__job-bar">
          <span className="vcp__job-bar-fill" style={{ width: `${j.pct}%` }} />
        </div>
      )}
      <div className="vcp__job-detail">{detailText(j)}</div>
      <div className="row" style={{ marginTop: 4 }}>
        <span className="hint mono">{j.outPath.split(/[\\/]/).pop()}</span>
        <span className="spacer" />
        {j.state === 'running' && (
          <button type="button" className="btn btn--ghost" onClick={onKill}>停止</button>
        )}
        {(j.state === 'done' || j.state === 'error' || j.state === 'killed' || j.state === 'cancelled') && (
          <button type="button" className="btn btn--ghost" onClick={onRemove}>移除</button>
        )}
      </div>
    </div>
  )
}
