import { useCallback, useEffect, useId, useReducer, useRef, useState, type JSX } from 'react'
import type { AppApi } from '@airship/contract'
import {
  LANG_LABEL,
  LANG_MODE_LABEL,
  LANG_MODES,
  THEME_LABEL,
  THEME_ORDER,
  useAppAutotest,
  useDict,
  useLang,
  useTheme,
  type LangMode,
  type ThemeMode
} from '@airship/sdk'
import { markPerf } from '@airship/sdk'
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  CheckboxField,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Progress,
  RadioGroupField,
  SelectField,
  SettingsGroup,
  SettingsItem,
  SettingsMeta,
  Switch,
  Toggle
} from '@airship/components'
import { version as appVersion } from './package.json'
import { Help } from './HelpTip'
import { speak, speakJoin, STR, type Msg } from './lang'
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
 * vcp — the FFmpeg orchestration console, desktop edition.
 *
 * Differences from the Avalonia version:
 *   - The UI moved from XAML to React; the layout is two columns ("settings left / queue right") so wide screens need no scrolling.
 *   - ffmpeg is discovered and launched by the backend process shipped inside the package (`backend.ts`); the renderer keeps only `api.backend.invoke`.
 *   - Temp subtitles land in the app's cache directory instead of system %TEMP%, so uninstalling/cache-clearing leaves nothing behind.
 *   - File browsing swapped the self-drawn directory tree for system dialogs; reads and writes off the path go through the bundled backend.
 *     That removes a whole tree's worth of code; the price is no in-UI directory browsing — a regression, accepted.
 *
 * UI wording goes through lang.ts and the SDK's language machinery, so switching the language re-paints
 * every sentence on screen: labels are dictionary keys; finished sentences composed by the pure modules
 * (command.ts checks, jobs.ts statuses and notes, state.ts subTitle) are stored and shown verbatim, then
 * translated at display time with speak()/speakJoin() — the ffmpeg command line itself is never touched.
 */
/** Language switcher inside the settings view; the words are the SDK's shared vocabulary (LA-002) */
function LangSwitch(): JSX.Element {
  const { mode, lang, setMode } = useLang()
  return (
    <SelectField
      label={LANG_LABEL[lang]}
      value={mode}
      onChange={(next) => setMode(next as LangMode)}
      options={LANG_MODES.map((m) => ({ value: m, label: LANG_MODE_LABEL[lang][m] }))}
    />
  )
}

/** In-window settings panel (VC-090~092): language, theme, app version; no new window, no route */
function SettingsView({ theme, onBack }: { theme: { mode: ThemeMode; setMode: (mode: ThemeMode) => void }; onBack(): void }): JSX.Element {
  const { lang, t } = useDict(STR)
  return (
    <Dialog open onOpenChange={(next) => !next && onBack()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('set.title')}</DialogTitle>
        </DialogHeader>
        <SettingsGroup>
          <SettingsItem title={t('set.lang')} description={t('set.langHint')}>
            <LangSwitch />
          </SettingsItem>
          <SettingsItem title={t('set.theme')} description={t('set.themeHint')}>
            {/* The three mode names are the SDK's shared vocabulary, in the tier of the language on screen. */}
            <SelectField
              label={t('set.theme')}
              value={theme.mode}
              onChange={(next) => theme.setMode(next as ThemeMode)}
              options={THEME_ORDER.map((mode) => ({ value: mode, label: THEME_LABEL[lang][mode] }))}
            />
          </SettingsItem>
          <SettingsMeta>{t('set.version', { version: appVersion })}</SettingsMeta>
        </SettingsGroup>
        <DialogFooter>
          <Button type="button" variant="outline" aria-label={t('btn.back')} onClick={onBack}>
            {t('btn.back')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default function VcpApp({ api }: { api: AppApi }): JSX.Element {
  const { lang, t } = useDict(STR)
  // Mounted at the app root (not only in the settings view) so a stored theme lands on the document at launch
  const theme = useTheme()
  const [showSettings, setShowSettings] = useState(false)
  const stateRef = useRef<AppState>(createState())
  const [, bump] = useReducer((x: number) => x + 1, 0)
  const mut = useCallback(
    (fn: (s: AppState) => void) => {
      const st = stateRef.current
      const containerBefore = st.out.container
      fn(st)
      // The output name follows the configuration; the rule lives in command.ts's syncOutPath, not re-written in the UI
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
  const [error, setError] = useState<Msg | null>(null)
  const [outStat, setOutStat] = useState<{ size: number } | null>(null)
  const [subPreviews, setSubPreviews] = useState<Record<string, string>>({})
  const [copied, setCopied] = useState(false)
  const [cacheDir, setCacheDir] = useState<string>('')

  /** Error-bar copy: dictionary {key,vars} or a module/backend sentence translated at display time */
  function say(m: Msg): string {
    return 'key' in m ? t(m.key, m.vars) : speak(lang, m.raw)
  }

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

  /* ---------- Output-path existence (for checks) ---------- */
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

  // State lives in a mutable ref whose identity never changes, so this one **cannot** be useMemo-cached:
  // the cached copy would be frozen at "no video opened yet" and no toggle would ever refresh the checks.
  const notes: Note[] = checks(s, outStat)

  /* ---------- Probing ---------- */

  const probeFile = useCallback(
    async (path: string): Promise<ProbeInfo> => {
      const exe = await runner.init()
      if (!exe) throw new Error('ffmpeg not found')
      const stat = await statFile(api, path)
      if (!stat) throw new Error(`Cannot read file: ${path}`)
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
      // After a source swap a level may have become an upscale: fall to a still-usable level; if none is left, turn scaling off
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
        title: t('dlg.open'),
        filters: [
          {
            name: t('flt.media'),
            extensions: [
              'mp4', 'mkv', 'mov', 'avi', 'webm', 'ts', 'm2ts', 'flv', 'wmv', 'mpg', 'mpeg', 'm4v', 'mts',
              'mp3', 'm4a', 'aac', 'flac', 'wav', 'opus', 'wma', 'ac3'
            ]
          },
          { name: t('flt.all'), extensions: ['*'] }
        ]
      })
      if (!picked || picked.length === 0) return
      const probe = await probeFile(picked[0]!)
      autoSelect(probe)
      void loadSubPreviews(probe)
    } catch (err) {
      setError({ raw: err instanceof Error ? err.message : String(err) })
    } finally {
      setProbing(false)
    }
  }

  /* ---------- Subtitle previews (for recognizing tracks) ---------- */

  const loadSubPreviews = async (probe: ProbeInfo): Promise<void> => {
    const exe = await runner.init()
    if (!exe) return
    const map: Record<string, string> = {}
    for (const stream of probe.streams.filter((x) => x.type === 'subtitle')) {
      if (isBitmapSub(stream)) {
        map[`s${stream.rel}`] = '(bitmap subtitle, copy-only)'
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
      title: t('dlg.subs'),
      filters: [{ name: t('flt.subs'), extensions: ['srt', 'ass', 'ssa', 'vtt'] }]
    })
    if (!picked) return
    mut((st) => {
      for (const path of picked) {
        const extId = st.extSubs.length
        st.extSubs.push({ embedded: false, rel: 0, extId, path, name: '' })
      }
    })
    // External subtitles are previewed by reading the file head directly; no second ffmpeg needed
    const map: Record<string, string> = {}
    for (let i = 0; i < picked.length; i++) {
      const bytes = await readHead(api, picked[i]!).catch(() => null)
      if (bytes) map[`e${s.extSubs.length + i}`] = subSnippet(decodeText(bytes))
    }
    setSubPreviews((prev) => ({ ...prev, ...map }))
  }

  /* ---------- Extracting embedded subtitles (burn-in needs a file on disk) ---------- */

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
      setError({ key: 'err.extract' })
      return null
    },
    [api, cacheDir, mut, runner]
  )

  /* ---------- Submit ---------- */

  const submit = async (): Promise<void> => {
    setError(null)
    const st = stateRef.current

    // Embedded subtitles to burn: extract first, then give this job its own private copy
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
      setError({ raw: err })
      return
    }
    queue.enqueue(spec)
    bump()
    void runner.pump()
  }

  /** Freeze one target file into a job under the current configuration; returns this row's note (streams that did not match, etc.) */
  const enqueueForTarget = async (path: string): Promise<string> => {
    const target = await probeFile(path)
    const cfg = stateRef.current
    const { state: batchState, notes: batchNotes, extractRequests } = forTarget(cfg, target, queue)

    // Burn-in subtitles must be re-extracted per target file; if extraction fails, this row degrades to "no subtitles"
    const extracted: Record<string, string> = {}
    for (const req of extractRequests) {
      const exe = await runner.init()
      if (!exe) continue
      const dest = `${cacheDir}/${req.destName}`
      const res = await runner.run([
        '-y', '-hide_banner', '-loglevel', 'error', '-i', target.path, '-map', `0:s:${req.rel}`, dest
      ])
      if (res.code === 0) extracted[req.key] = dest
      else batchNotes.push('Subtitle extraction failed; this job carries no subtitles')
    }

    const outPath = uniquePath(batchState.out.path, queue.liveOutPaths)
    const spec = buildBatchSpec(
      batchState,
      extracted,
      outPath,
      [...new Set(batchNotes)].join('; '),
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
        title: t('dlg.batch'),
        multiple: true,
        filters: [{ name: t('flt.media'), extensions: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'ts', 'm2ts'] }]
      })
      if (!picked) return

      for (const path of picked) await enqueueForTarget(path)
      bump()
      void runner.pump()
    } catch (err) {
      setError({ raw: err instanceof Error ? err.message : String(err) })
    } finally {
      setProbing(false)
    }
  }

  /* ---------- One-click fixes from the checks ---------- */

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
          // Swap the container only; mut's one rule tidies the name (never hand-typed → recompute; hand-typed → swap the extension)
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

  /* ---------- Screenshot-mode automation: verification with real videos ---------- */

  useAppAutotest(
    'airship-ffmpeg',
    async (path) => {
      const st = await statFile(api, path)

      // Passing a directory = batch rehearsal: probe the first as the baseline, enqueue the rest under the current settings.
      // Deliberately no pump() here: what is verified is "stream re-selection, clash renames, notes written into note",
      // not tens of seconds of real encoding again — that is what the e2e test covers.
      if (st?.isDirectory) {
        const names = await listDir(api, path)
        const sep = path.includes('\\') && !path.includes('/') ? '\\' : '/'
        const media = (names ?? [])
          .filter((n) => /\.(mp4|mkv|mov|webm|avi|ts|m2ts)$/i.test(n))
          .map((n) => `${path.replace(/[\\/]+$/, '')}${sep}${n}`)
        if (media.length < 2) throw new Error(`Fewer than two media files in the directory: ${media.length}`)

        const base = media[0]!
        const probe = await probeFile(base)
        autoSelect(probe)
        mut((st) => void (st.scale.on = true))

        for (const target of media.slice(1)) await enqueueForTarget(target)
        bump()
        markPerf(`batch-enqueued ${media.length - 1} files`)
        return
      }

      const probe = await probeFile(path)
      autoSelect(probe)
      markPerf('probe done (ffmpeg -i parse)')
    },
    (message) => setError({ raw: message })
  )

  /* ---------- Render ---------- */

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
        <Button type="button" disabled={probing} onClick={() => void openVideo()}>
          {probing ? t('btn.opening') : t('btn.open')}
        </Button>
        <Button type="button" variant="outline" disabled={!probe || probing} onClick={() => void batchAdd()}>
          {t('btn.batch')}
        </Button>
        {probe ? (
          <div className="vcp__src">
            <span className="vcp__src-name" title={probe.path}>{probe.name}</span>
            <span className="hint">
              {probe.durationText} · {probe.format} · {probe.bitrate} kb/s · {human(probe.size)} ·{' '}
              {t('top.streams', { count: probe.streams.length })}
            </span>
          </div>
        ) : (
          <span className="hint">{t('top.none')}</span>
        )}
        <span className="spacer" />
        {ffmpegReady === false && <span className="chip chip--bad">{t('chip.bad')}</span>}
        {ffmpegReady === true && <span className="chip chip--ok">{t('chip.ok')}</span>}
        <Button type="button" variant="outline" aria-label={t('btn.settings')} onClick={() => setShowSettings(true)}>
          {t('btn.settings')}
        </Button>
      </header>

      {showSettings && <SettingsView theme={theme} onBack={() => setShowSettings(false)} />}

      {error && <div className="vcp__error">{say(error)}</div>}

      <div className="vcp__body">
        <div className="vcp__left">
          {/* Stream picker */}
          <Card>
            <CardHeader>
              <CardTitle>{t('card.streams')}</CardTitle>
            </CardHeader>
            <CardContent>
            {!probe ? (
              <p className="hint">{t('streams.hint')}</p>
            ) : (
              <div className="vcp__streams">
                <div className="vcp__stream-group">
                  <div className="vcp__stream-head">
                    <span className="vcp__stream-label">{t('grp.video')}</span>
                    <Help k="video" />
                  </div>
                  <RadioGroupField
                    className="row row--wrap"
                    label={t('grp.video')}
                    testId="vcp-video"
                    value={s.keep.videoRel === null ? 'none' : String(s.keep.videoRel)}
                    onChange={(next) =>
                      mut((st) => void (st.keep.videoRel = next === 'none' ? null : Number(next)))
                    }
                    options={[
                      ...videos.map((v) => ({
                        value: String(v.rel),
                        label: `v:${v.rel} ${v.codec} ${v.w}x${v.h} ${v.fps ? `${v.fps}fps` : ''}${isCover(v) ? t('tag.cover') : ''}`,
                        className: 'vcp__pick'
                      })),
                      { value: 'none', label: t('stream.noVideo'), className: 'vcp__pick' }
                    ]}
                  />
                </div>

                <div className="vcp__stream-group">
                  <div className="vcp__stream-head">
                    <span className="vcp__stream-label">{t('grp.audio')}</span>
                    <Help k="audio" />
                  </div>
                  <div className="row row--wrap">
                    {audios.map((a) => (
                      <CheckboxField
                        key={`a${a.rel}`}
                        className="vcp__pick"
                        testId={`vcp-audio-${a.rel}`}
                        checked={s.keep.audioRels.includes(a.rel)}
                        label={`a:${a.rel} ${a.codec} ${a.lang} ${a.channels}ch ${a.isDefault ? t('tag.default') : ''}`}
                        onChange={() =>
                          mut((st) => {
                            const i = st.keep.audioRels.indexOf(a.rel)
                            if (i >= 0) st.keep.audioRels.splice(i, 1)
                            else st.keep.audioRels.push(a.rel)
                          })
                        }
                      />
                    ))}
                    {audios.length === 0 && <span className="hint">{t('stream.noAudio')}</span>}
                  </div>
                </div>

                <div className="vcp__stream-group">
                  <div className="vcp__stream-head">
                    <span className="vcp__stream-label">{t('grp.subs')}</span>
                    <Help k="sub" />
                  </div>
                  <div className="row row--wrap">
                    {subs.map((sub) => (
                      <PickCheck
                        key={`s${sub.rel}`}
                        testId={`vcp-sub-${sub.rel}`}
                        checked={s.keep.subs.some((x) => x.embedded && x.rel === sub.rel)}
                        title={speak(lang, subPreviews[`s${sub.rel}`] ?? '')}
                        label={`s:${sub.rel} ${sub.codec} ${sub.lang || sub.title || t('untitled')}${isBitmapSub(sub) ? t('tag.bitmap') : ''}`}
                        onChange={() => toggleSub(sub, true)}
                      />
                    ))}
                    {s.extSubs.map((e) => (
                      <PickCheck
                        key={`e${e.extId}`}
                        testId={`vcp-extsub-${e.extId}`}
                        checked={s.keep.subs.some((x) => !x.embedded && x.extId === e.extId)}
                        title={speak(lang, subPreviews[`e${e.extId}`] ?? '')}
                        label={`ext:${e.extId} ${speak(lang, subTitle(e))}`}
                        onChange={() => toggleSub(e, false)}
                      />
                    ))}
                    <Button type="button" variant="ghost" onClick={() => void addExtSub()}>
                      {t('btn.extSub')}
                    </Button>
                  </div>
                  <div className="row" style={{ marginTop: 8 }}>
                    <span className="hint">{t('sub.mode')}</span>
                    <Help k="submode" />
                    <RadioGroupField
                      className="vcp__submode"
                      label={t('sub.mode')}
                      testId="vcp-submode"
                      value={s.keep.subMode}
                      onChange={(next) => mut((st) => void (st.keep.subMode = next as AppState['keep']['subMode']))}
                      options={[
                        { value: 'soft', label: t('sub.soft'), className: 'vcp__pick' },
                        { value: 'burn', label: t('sub.burn'), className: 'vcp__pick' }
                      ]}
                    />
                  </div>
                </div>
              </div>
            )}
            </CardContent>
          </Card>

          <ProcessPanel s={s} mut={mut} />
          <OutputPanel s={s} mut={mut} api={api} />

          <Card>
            <CardHeader>
              <CardTitle>{t('card.checks')}</CardTitle>
            </CardHeader>
            <CardContent>
            {notes.length === 0 ? (
              <p className="hint">{t('checks.none')}</p>
            ) : (
              <ul className="vcp__notes">
                {notes.map((noteItem, i) => (
                  <li key={i} className={`vcp__note vcp__note--${noteItem.level}`}>
                    <span className="vcp__note-msg">{speak(lang, noteItem.msg)}</span>
                    {noteItem.fix && (
                      <Button type="button" variant="ghost" onClick={() => applyFix(noteItem.fix!)}>
                        {speak(lang, noteItem.fixLabel ?? '')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('card.command')}</CardTitle>
            </CardHeader>
            <CardContent>
            <pre className="vcp__cmd selectable">{cmd}</pre>
            <div className="row" style={{ marginTop: 8 }}>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard?.writeText(cmd)
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1500)
                }}
              >
                {copied ? t('btn.copied') : t('btn.copy')}
              </Button>
              <Button type="button" disabled={!probe || hasErrors} onClick={() => void submit()}>
                {t('btn.submit')}
              </Button>
            </div>
            </CardContent>
          </Card>
        </div>

        <aside className="vcp__right">
          <div className="row">
            <span className="vcp__queue-summary">{speakJoin(lang, queue.summary)}</span>
            <span className="spacer" />
            <Button type="button" variant="ghost" onClick={() => runner.stopAll()}>
              {t('btn.stopAll')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                queue.clearFinished()
                bump()
              }}
            >
              {t('btn.clear')}
            </Button>
          </div>
          <div className="vcp__queue">
            {queue.jobs.length === 0 ? (
              <p className="hint">{t('queue.empty')}</p>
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

/* ================= Sub-panels ================= */

interface PanelProps {
  s: AppState
  mut: (fn: (s: AppState) => void) => void
}

/**
 * One level key: reads 1080p or 2160p; the chosen level is lit (a pressed Toggle — lighting one turns the other off).
 * The level above the source would upscale, so it is greyed out with the reason on hover and the accessible
 * name (greyed and selected read from the same copy).
 */
function LevelKey({ s, mut, p }: PanelProps & { p: ScaleLevel }): JSX.Element {
  const { lang } = useDict(STR)
  const srcH = mainVideo(s)?.h ?? 0
  const why = speak(lang, levelReason(p, s.probe, srcH))
  return (
    <Toggle
      type="button"
      variant="outline"
      className="vcp__level"
      data-test={`scale-level-${p}`}
      disabled={p > srcH}
      title={why}
      aria-label={why}
      pressed={s.scale.p === p}
      onPressedChange={(next) => {
        if (next) mut((st) => void (st.scale.p = p))
      }}
    >
      {p}p
    </Toggle>
  )
}

function ProcessPanel({ s, mut }: PanelProps): JSX.Element {
  const { lang, t } = useDict(STR)
  const srcH = mainVideo(s)?.h ?? 0
  // When both levels sit above the source the whole row is unusable: grey the switch, do not leave two dead keys for the user to poke
  const noLevel = usableLevels(srcH).length === 0

  return (
    <Card data-test="vcp-chain">
      <CardHeader>
        <CardTitle>{t('card.chain')}</CardTitle>
      </CardHeader>
      <CardContent>
      <div className="field-grid">
        <div className="field-label">
          <label>{t('help.scale.title')}</label>
          <Help k="scale" />
        </div>
        <div className="row">
          <RowSwitch
            testId="toggle-scale"
            on={s.scale.on}
            onChange={(v) => mut((st) => void (st.scale.on = v))}
            disabled={noLevel}
            disabledHint={speak(lang, scaleSwitchReason(s.probe, srcH))}
          />
          {s.scale.on && (
            <>
              <LevelKey s={s} mut={mut} p={1080} />
              <LevelKey s={s} mut={mut} p={2160} />
            </>
          )}
        </div>

        <div className="field-label">
          <label>{t('help.pad.title')}</label>
          <Help k="pad" />
        </div>
        <div className="row">
          <RowSwitch testId="toggle-pad" on={s.pad.on} onChange={(v) => mut((st) => void (st.pad.on = v))} />
          {s.pad.on && (
            <>
              <Input className="vcp__num" type="number" value={s.pad.w} onChange={(e) => mut((st) => void (st.pad.w = Number(e.target.value)))} />
              <span className="hint">×</span>
              <Input className="vcp__num" type="number" value={s.pad.h} onChange={(e) => mut((st) => void (st.pad.h = Number(e.target.value)))} />
            </>
          )}
        </div>

        <div className="field-label">
          <label>{t('help.fps.title')}</label>
          <Help k="fps" />
        </div>
        <div className="row">
          <RowSwitch testId="toggle-fps" on={s.fps.on} onChange={(v) => mut((st) => void (st.fps.on = v))} />
          {s.fps.on && (
            <Input className="vcp__num" type="number" value={s.fps.v} onChange={(e) => mut((st) => void (st.fps.v = Number(e.target.value)))} />
          )}
        </div>

        <div className="field-label">
          <label>{t('help.trim.title')}</label>
          <Help k="trim" />
        </div>
        <div className="row">
          <RowSwitch testId="toggle-trim" on={s.trim.on} onChange={(v) => mut((st) => void (st.trim.on = v))} />
          {s.trim.on && (
            <>
              <Input className="vcp__time" placeholder={t('trim.start')} value={s.trim.ss} onChange={(e) => mut((st) => void (st.trim.ss = e.target.value))} />
              <span className="hint">→</span>
              <Input className="vcp__time" placeholder={t('trim.end')} value={s.trim.to} onChange={(e) => mut((st) => void (st.trim.to = e.target.value))} />
              <CheckboxField
                className="vcp__pick"
                testId="trim-fast"
                checked={s.trim.fast}
                label={t('trim.fast')}
                onChange={(next) => mut((st) => void (st.trim.fast = next))}
              />
            </>
          )}
        </div>

        <div className="field-label">
          <label>{t('help.eq.title')}</label>
          <Help k="eq" />
        </div>
        <div className="row">
          <RowSwitch testId="toggle-eq" on={s.eq.on} onChange={(v) => mut((st) => void (st.eq.on = v))} />
          {s.eq.on && (
            <>
              <span className="hint">{t('eq.bright')}</span>
              <Input className="vcp__num" type="number" step="0.05" value={s.eq.b} onChange={(e) => mut((st) => void (st.eq.b = Number(e.target.value)))} />
              <span className="hint">{t('eq.contrast')}</span>
              <Input className="vcp__num" type="number" step="0.05" value={s.eq.c} onChange={(e) => mut((st) => void (st.eq.c = Number(e.target.value)))} />
              <span className="hint">{t('eq.sat')}</span>
              <Input className="vcp__num" type="number" step="0.05" value={s.eq.s} onChange={(e) => mut((st) => void (st.eq.s = Number(e.target.value)))} />
            </>
          )}
        </div>

        <div className="field-label">
          <label>{t('help.vol.title')}</label>
          <Help k="vol" />
        </div>
        <div className="row">
          <RowSwitch testId="toggle-vol" on={s.vol.on} onChange={(v) => mut((st) => void (st.vol.on = v))} />
          {s.vol.on && (
            <>
              <Input className="vcp__num" type="number" step="0.1" value={s.vol.v} onChange={(e) => mut((st) => void (st.vol.v = Number(e.target.value)))} />
              <span className="hint">×</span>
            </>
          )}
        </div>

        <div className="field-label">
          <label>{t('help.loud.title')}</label>
          <Help k="loud" />
        </div>
        <RowSwitch testId="toggle-loud" on={s.loud.on} onChange={(v) => mut((st) => void (st.loud.on = v))} />

        <div className="field-label">
          <label>{t('help.text.title')}</label>
          <Help k="text" />
        </div>
        <div className="row">
          <RowSwitch testId="toggle-text" on={s.text.on} onChange={(v) => mut((st) => void (st.text.on = v))} />
          {s.text.on && (
            <>
              <Input className="vcp__textin" value={s.text.t} onChange={(e) => mut((st) => void (st.text.t = e.target.value))} />
              <Input className="vcp__num" type="number" value={s.text.size} onChange={(e) => mut((st) => void (st.text.size = Number(e.target.value)))} />
              <SelectField
                label={t('help.text.title')}
                value={s.text.pos}
                onChange={(next) => mut((st) => void (st.text.pos = next))}
                options={(['Bottom right', 'Bottom left', 'Top right', 'Top left'] as const).map((p) => ({
                  value: p,
                  label: t(`pos.${{ 'Bottom right': 'br', 'Bottom left': 'bl', 'Top right': 'tr', 'Top left': 'tl' }[p]}`)
                }))}
              />
            </>
          )}
        </div>
      </div>
      </CardContent>
    </Card>
  )
}

function OutputPanel({ s, mut, api }: PanelProps & { api: AppApi }): JSX.Element {
  const { t } = useDict(STR)
  const o = s.out
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('card.output')}</CardTitle>
      </CardHeader>
      <CardContent>
      <div className="field-grid">
        <div className="field-label">
          <label>{t('help.container.title')}</label>
          <Help k="container" />
        </div>
        <SelectField
          label={t('help.container.title')}
          value={o.container}
          onChange={(next) => mut((st) => void (st.out.container = next))}
          options={['mp4', 'mkv', 'mov', 'webm'].map((c) => ({ value: c, label: c }))}
        />

        <div className="field-label">
          <label>{t('help.vcodec.title')}</label>
          <Help k="vcodec" />
        </div>
        <SelectField
          label={t('help.vcodec.title')}
          value={o.vcodec}
          onChange={(next) => mut((st) => void (st.out.vcodec = next))}
          options={VCODECS.map((c) => ({ value: c.v, label: `${c.v} · ${t(`vc.${c.v}`)}` }))}
        />

        <div className="field-label">
          <label>{t('help.crf.title')}</label>
          <Help k="crf" />
        </div>
        <div className="row">
          <span className="hint">{t('lbl.crf')}</span>
          <Input className="vcp__num" value={o.crf} onChange={(e) => mut((st) => void (st.out.crf = e.target.value))} />
          <SelectField
            label={t('help.crf.title')}
            value={o.preset}
            onChange={(next) => mut((st) => void (st.out.preset = next))}
            options={(['ultrafast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'] as const).map(
              (p) => ({ value: p, label: p })
            )}
          />
        </div>

        <div className="field-label">
          <label>{t('grp.audio')}</label>
          <Help k="acodec" />
        </div>
        <div className="row">
          <SelectField
            label={t('grp.audio')}
            value={o.acodec}
            onChange={(next) => mut((st) => void (st.out.acodec = next))}
            options={ACODECS.map((c) => ({ value: c.v, label: `${c.v} · ${t(`ac.${c.v}`)}` }))}
          />
          <Input className="vcp__num" value={o.abitrate} onChange={(e) => mut((st) => void (st.out.abitrate = e.target.value))} />
        </div>

        <label>{t('lbl.options')}</label>
        <div className="row">
          <CheckboxField className="vcp__pick" testId="opt-faststart" checked={o.faststart} label="faststart" onChange={(next) => mut((st) => void (st.out.faststart = next))} />
          <Help k="faststart" />
          <CheckboxField className="vcp__pick" testId="opt-pixfmt" checked={o.pixFmt} label="yuv420p" onChange={(next) => mut((st) => void (st.out.pixFmt = next))} />
          <Help k="pixfmt" />
        </div>

        <div className="field-label">
          <label>{t('help.extra.title')}</label>
          <Help k="extra" />
        </div>
        <Input className="mono" placeholder={t('extra.ph')} value={o.extra} onChange={(e) => mut((st) => void (st.out.extra = e.target.value))} />

        <div className="field-label">
          <label>{t('help.outpath.title')}</label>
          <Help k="outpath" />
        </div>
        <div className="row">
          <Input
            className="vcp__path"
            value={o.path}
            onChange={(e) =>
              mut((st) => {
                st.out.path = e.target.value
                st.out.pathTouched = true
              })
            }
          />
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              const target = await api.dialog.saveFile({
                title: t('help.outpath.title'),
                defaultPath: o.path || undefined,
                filters: [{ name: t('flt.video'), extensions: [o.container] }]
              })
              if (target)
                mut((st) => {
                  st.out.path = target
                  st.out.pathTouched = true
                })
            }}
          >
            {t('btn.saveAs')}
          </Button>
        </div>
      </div>
      </CardContent>
    </Card>
  )
}

/**
 * The chain-row switch (Scale / Pad / FPS / Trim / EQ / Volume / Loudness / Subtitle track):
 * the library Switch, greyed out with the reason spelled out as its accessible name (VC-084).
 */
function RowSwitch({
  testId,
  on,
  onChange,
  disabled,
  disabledHint
}: {
  testId: string
  on: boolean
  onChange: (v: boolean) => void
  /** When this whole chain row is unusable for the source, the switch itself greys out; the reason rides on hover and the accessible name */
  disabled?: boolean
  disabledHint?: string
}): JSX.Element {
  return (
    <Switch
      data-test={testId}
      checked={on}
      disabled={disabled}
      title={disabled ? disabledHint : undefined}
      aria-label={disabled ? disabledHint : undefined}
      onCheckedChange={(next) => onChange(next === true)}
    />
  )
}

/** A stream pick (audio / subtitle): the checkbox row, the preview sentence on hover, the tag as its name. */
function PickCheck({
  testId,
  checked,
  title,
  label,
  onChange
}: {
  testId: string
  checked: boolean
  title: string
  label: string
  onChange: (next: boolean) => void
}): JSX.Element {
  return (
    <CheckboxField
      className="vcp__pick"
      testId={testId}
      checked={checked}
      title={title}
      label={label}
      onChange={onChange}
    />
  )
}

function JobRow({ j, onKill, onRemove }: { j: JobSpec; onKill(): void; onRemove(): void }): JSX.Element {
  const { lang, t } = useDict(STR)
  return (
    <div className={`vcp__job vcp__job--${j.state}`}>
      <div className="vcp__job-head">
        <span className="vcp__job-no">#{j.no}</span>
        <span className="vcp__job-title" title={j.outPath}>{j.title}</span>
        <span className={`vcp__job-state vcp__job-state--${j.state}`}>{speak(lang, statusText(j))}</span>
      </div>
      {j.state === 'running' && (
        <div className="vcp__job-bar">
          <span className="vcp__job-bar-fill" style={{ width: `${j.pct}%` }} />
        </div>
      )}
      <div className="vcp__job-detail">{speakJoin(lang, detailText(j))}</div>
      <div className="row" style={{ marginTop: 4 }}>
        <span className="hint mono">{j.outPath.split(/[\\/]/).pop()}</span>
        <span className="spacer" />
        {j.state === 'running' && (
          <Button type="button" variant="ghost" onClick={onKill}>{t('btn.stop')}</Button>
        )}
        {(j.state === 'done' || j.state === 'error' || j.state === 'killed' || j.state === 'cancelled') && (
          <Button type="button" variant="ghost" onClick={onRemove}>{t('btn.remove')}</Button>
        )}
      </div>
    </div>
  )
}
