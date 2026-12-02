import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { IconButton } from '@airship/sdk'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@airship/components'
import type { AppApi } from '@airship/contract'
import { jobEvent, loadImages, nextJobId, type WslcChunk, type WslcExit, type WslcRunner } from './cli'
import { cleanWslcError, errorMessage } from './parse'
import { imageIsTagged, imageReference } from './model'
import { useUi, type Msg } from './lang'
import { useShellEvents } from './hooks'
import {
  PULL_POLICIES,
  describeRunIssue,
  emptyRunSpec,
  recordRunHistory,
  runArgs,
  runCommand,
  tryParseRun,
  validateRunSpec,
  newEnvRow,
  newLabelRow,
  newPathRow,
  newPortRow,
  newVolumeRow,
  type EnvRow,
  type LabelRow,
  type PathRow,
  type PortRow,
  type RunHistoryEntry,
  type RunSpec,
  type VolumeRow
} from './run'

/**
 * The "Compose" page (the shadow of the RB book).
 *
 * The form is the single source of truth: the command, the validation, and the clickability are
 * all computed on the spot from the same RunSpec (RB-003/008). This page stays usable on machines
 * without wslc — filling the form, assembling the command, copying, and read-back never touch a
 * process; only pressing "Run here" ever speaks the missing-wslc sentence.
 *
 * All display wording lives in lang.ts: notices and errors are held in state as {key,vars}/{raw},
 * so a language switch re-paints them; wslc's own output lines stay raw.
 */

interface RowMap {
  ports: PortRow
  volumes: VolumeRow
  envVars: EnvRow
  labels: LabelRow
  tmpfsPaths: PathRow
}

type ListKey = keyof RowMap

const NEW_ROW: Record<ListKey, () => RowMap[ListKey]> = {
  ports: newPortRow,
  volumes: newVolumeRow,
  envVars: newEnvRow,
  labels: newLabelRow,
  tmpfsPaths: newPathRow
}

interface ExecJob {
  jobId: string
  /** Whether background or foreground was checked at the moment Run was pressed: it decides the closing sentence */
  detach: boolean
}

interface Props {
  api: AppApi
  /** Renders fine without wslc: only "Run here" ever mentions it */
  runner: WslcRunner | null
}

/**
 * The shared picker built from the library's raw parts.
 *
 * The thin `SelectField` covers a pick that only reports back what was chosen; these two also have
 * to answer "which tier does this picker currently read" (RB-032/035/037), and the harness reads
 * that off the control's own `data-value` — a hook SelectField puts on its options but not on its
 * trigger. The wording is unchanged: every label comes from lang.ts or is the wslc value itself.
 */
function Picker({
  label,
  testId,
  value,
  placeholder,
  options,
  onChange
}: {
  label: string
  testId?: string
  value: string
  placeholder?: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}): JSX.Element {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={label}
        title={label}
        data-test={testId}
        data-field="select"
        data-value={value}
        className="w-full"
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map((option) => (
          <SelectItem key={option.value || '__none__'} value={option.value} data-value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function RunView({ api, runner }: Props): JSX.Element {
  const { t, say } = useUi()
  const [spec, setSpec] = useState<RunSpec>(emptyRunSpec)
  const [notice, setNotice] = useState<Msg | null>(null)
  const [error, setError] = useState<Msg | null>(null)
  const [output, setOutput] = useState<string[]>([])
  const [executed, setExecuted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState<RunHistoryEntry[]>([])
  const [candidates, setCandidates] = useState<string[]>([])

  const busyRef = useRef(false)
  const job = useRef<ExecJob | null>(null)
  const stoppedByUser = useRef(false)
  const partial = useRef('')
  const stdoutRaw = useRef('')
  const stderrRaw = useRef('')
  const box = useRef<HTMLPreElement | null>(null)
  const candidatesFetched = useRef(false)

  const command = runCommand(spec)
  const issues = validateRunSpec(spec)
  const canRun = issues.length === 0

  const patch = useCallback((part: Partial<RunSpec>): void => {
    setSpec((s) => ({ ...s, ...part }))
  }, [])

  const addList = useCallback((key: ListKey): void => {
    setSpec((s) => ({ ...s, [key]: [...s[key], NEW_ROW[key]()] }))
  }, [])

  const dropList = useCallback((key: ListKey, index: number): void => {
    setSpec((s) => ({ ...s, [key]: s[key].filter((_, i) => i !== index) }))
  }, [])

  const setList = useCallback(<K extends ListKey>(key: K, index: number, part: Partial<RowMap[K]>): void => {
    setSpec((s) => ({ ...s, [key]: s[key].map((row, i) => (i === index ? { ...row, ...part } : row)) }))
  }, [])

  /* ---------------- image candidates: a helping hand, not a roadblock (RB-038/039) ---------------- */

  useEffect(() => {
    if (!runner || candidatesFetched.current) return
    candidatesFetched.current = true
    void loadImages(runner)
      .then((list) => setCandidates(list.filter(imageIsTagged).map(imageReference)))
      .catch(() => {
        // Leave it empty when the read fails: manual typing is never affected, and no error pops
      })
  }, [runner])

  /* ---------------- copy and read-back (RB-025~033) ---------------- */

  /** The clipboard goes through the native browser surface (not the bridge); if it is unavailable, say so once as a failure */
  const clipboardFace = (): Clipboard => {
    const clip = globalThis.navigator?.clipboard
    if (!clip) throw new Error('no clipboard surface')
    return clip
  }

  const copy = async (): Promise<void> => {
    try {
      await clipboardFace().writeText(command)
      setNotice({ key: 'run.copyOk' })
      setError(null)
    } catch {
      setNotice(null)
      setError({ key: 'run.copyFail' })
    }
  }

  const importFromClipboard = async (): Promise<void> => {
    if (busyRef.current) return
    let text = ''
    try {
      text = await clipboardFace().readText()
    } catch (err) {
      setError({ raw: errorMessage(err) })
      return
    }
    if (text.trim().length === 0) {
      setNotice(null)
      setError({ key: 'run.clipEmpty' })
      return
    }
    const parsed = tryParseRun(text)
    if (parsed === null) {
      // Anything unintelligible leaves the form untouched (RB-029)
      setNotice(null)
      setError({ key: 'run.notRun' })
      return
    }
    setSpec(parsed)
    setNotice({ key: 'run.imported' })
    setError(null)
  }

  /* ---------------- in-place execution (RB-020~024, 042) ---------------- */

  const execute = (): void => {
    if (busyRef.current || !canRun) return
    if (runner === null) {
      // The form stays usable; only this step says this sentence; a run that never started does not count and does not enter history
      setNotice(null)
      setError({ key: 'wslc.missing' })
      return
    }
    // Recorded at the press, regardless of outcome (RB-042)
    setHistory((prev) => recordRunHistory(prev, runCommand(spec), Date.now()))

    const jobId = nextJobId('run')
    job.current = { jobId, detach: spec.detach }
    busyRef.current = true
    setBusy(true)
    stoppedByUser.current = false
    partial.current = ''
    stdoutRaw.current = ''
    stderrRaw.current = ''
    setOutput([])
    setExecuted(true)
    setNotice(null)
    setError(null)

    void runner.start(jobId, runArgs(spec)).catch((err: unknown) => {
      job.current = null
      busyRef.current = false
      setBusy(false)
      setError({ raw: errorMessage(err) })
    })
  }

  const kill = (): void => {
    const current = job.current
    if (!runner || !current) return
    stoppedByUser.current = true
    void runner.kill(current.jobId).catch(() => undefined)
  }

  const clearAll = (): void => {
    if (busyRef.current) return
    setSpec(emptyRunSpec())
    setOutput([])
    setExecuted(false)
    setNotice(null)
    setError(null)
  }

  const restore = (entry: RunHistoryEntry): void => {
    if (busyRef.current) {
      setNotice(null)
      setError({ key: 'run.restoreBusy' })
      return
    }
    const parsed = tryParseRun(entry.command)
    if (parsed === null) {
      setNotice(null)
      setError({ key: 'run.notRun' })
      return
    }
    setSpec(parsed)
    setNotice({ key: 'run.fromHistory' })
    setError(null)
  }

  /* ---------------- events flowing back ---------------- */

  const appendLines = (incoming: string[]): void => {
    if (incoming.length === 0) return
    setOutput((prev) => prev.concat(incoming))
  }

  /** Chunk tails are often half a line: buffer first, show once the line completes */
  const ingest = (text: string, sink: (line: string) => void): void => {
    partial.current += text
    const pieces = partial.current.split('\n')
    partial.current = pieces.pop() ?? ''
    pieces.forEach((line) => sink(line.endsWith('\r') ? line.slice(0, -1) : line))
  }

  useShellEvents(api, (event) => {
    const current = job.current
    if (!current) return

    const chunk = jobEvent<WslcChunk>(event, 'job:chunk')
    if (chunk) {
      if (chunk.jobId !== current.jobId) return
      if (chunk.stream === 'stdout') {
        stdoutRaw.current += chunk.text
        ingest(chunk.text, (line) => appendLines([line]))
      } else {
        // stderr never enters the output box: its sentence is spoken, cleaned, by the error bar — the boilerplate must not stay on screen (RB-024)
        stderrRaw.current += chunk.text
      }
      return
    }

    const exit = jobEvent<WslcExit>(event, 'job:exit')
    if (!exit || exit.jobId !== current.jobId) return

    const rest = partial.current.replace(/\r$/, '')
    partial.current = ''
    if (rest.length > 0) appendLines([rest])

    job.current = null
    busyRef.current = false
    setBusy(false)

    if (stoppedByUser.current) {
      stoppedByUser.current = false
      setNotice({ key: 'run.killed' })
      return
    }
    if (exit.code !== 0) {
      setError({ raw: cleanWslcError(stderrRaw.current) })
      return
    }
    if (current.detach) {
      const id = stdoutRaw.current
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line.length > 0)
      setNotice(id ? { key: 'run.started', vars: { id } } : { key: 'run.noId' })
    }
  })

  // The output box stays pinned to the most recently written line (RB-051)
  useEffect(() => {
    const el = box.current
    if (el) el.scrollTop = el.scrollHeight
  }, [output])

  /* ---------------- rendering ---------------- */

  return (
    <div className="wsld__page wsld__run">
      <div className="wsld__run-cols">
        <div className="wsld__run-form">
          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('sec.basic')}</h3>
            <label className="wsld__run-field">
              <span className="wsld__field">{t('fld.image')}</span>
              <input
                className="input"
                data-test="compose-image"
                aria-label={t('fld.image')}
                placeholder={t('run.phImage')}
                list="wsld-run-images"
                value={spec.image}
                onChange={(e) => patch({ image: e.target.value })}
              />
              <datalist id="wsld-run-images">
                {candidates.map((ref) => (
                  <option key={ref} value={ref} />
                ))}
              </datalist>
            </label>
            <label className="wsld__run-field">
              <span className="wsld__field">{t('lbl.name')}</span>
              <input
                className="input"
                data-test="compose-name"
                aria-label={t('lbl.name')}
                value={spec.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <div className="wsld__run-checks">
              <label className="wsld__check">
                <input
                  type="checkbox"
                  data-test="compose-detach"
                  aria-label={t('chk.detach')}
                  checked={spec.detach}
                  onChange={(e) => patch({ detach: e.target.checked })}
                />
                <span>{t('chk.detach')}</span>
              </label>
              <label className="wsld__check">
                <input
                  type="checkbox"
                  data-test="compose-rm"
                  aria-label={t('chk.rm')}
                  checked={spec.rm}
                  onChange={(e) => patch({ rm: e.target.checked })}
                />
                <span>{t('chk.rm')}</span>
              </label>
              <label className="wsld__check">
                <input
                  type="checkbox"
                  data-test="compose-interactive"
                  aria-label={t('chk.interactive')}
                  checked={spec.interactive}
                  onChange={(e) => patch({ interactive: e.target.checked })}
                />
                <span>{t('chk.interactive')}</span>
              </label>
              <label className="wsld__check">
                <input
                  type="checkbox"
                  data-test="compose-tty"
                  aria-label={t('chk.tty')}
                  checked={spec.tty}
                  onChange={(e) => patch({ tty: e.target.checked })}
                />
                <span>{t('chk.tty')}</span>
              </label>
              <label className="wsld__check">
                <input
                  type="checkbox"
                  data-test="compose-publish-all"
                  aria-label={t('aria.publishAll')}
                  checked={spec.publishAll}
                  onChange={(e) => patch({ publishAll: e.target.checked })}
                />
                <span>{t('chk.publishAll')}</span>
              </label>
            </div>
            <label className="wsld__run-field">
              <span className="wsld__field">{t('lbl.pullPolicy')}</span>
              {/* "No policy picked" is the empty value: the picker reads its own placeholder line,
                  which is exactly the sentence RB-035 pins (RB-003 leaves --pull off the command). */}
              <Picker
                label={t('lbl.pullPolicy')}
                testId="compose-pull-policy"
                value={spec.pullPolicy}
                placeholder={t('opt.pullDefault')}
                options={[
                  { value: '', label: t('opt.pullDefault') },
                  ...PULL_POLICIES.map((policy) => ({ value: policy, label: policy }))
                ]}
                onChange={(next) => patch({ pullPolicy: next })}
              />
            </label>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('sec.startup')}</h3>
            <label className="wsld__run-field">
              <span className="wsld__field">{t('lbl.entrypoint')}</span>
              <input
                className="input"
                data-test="compose-entrypoint"
                aria-label={t('lbl.entrypoint')}
                value={spec.entrypoint}
                onChange={(e) => patch({ entrypoint: e.target.value })}
              />
            </label>
            <label className="wsld__run-field">
              <span className="wsld__field">{t('fld.command')}</span>
              <input
                className="input"
                data-test="compose-command"
                aria-label={t('fld.command')}
                value={spec.command}
                onChange={(e) => patch({ command: e.target.value })}
              />
            </label>
            <textarea
              className="input wsld__run-area"
              data-test="compose-args"
              aria-label={t('aria.args')}
              rows={2}
              placeholder={t('run.phArgs')}
              value={spec.arguments}
              onChange={(e) => patch({ arguments: e.target.value })}
            />
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('sec.ports')}</h3>
            {spec.ports.map((port, index) => (
              <div className="wsld__run-row" key={index}>
                <input
                  className="input"
                  data-test={`compose-host-ip-${index + 1}`}
                  aria-label={t('aria.bindIp')}
                  placeholder="127.0.0.1"
                  value={port.hostIp}
                  onChange={(e) => setList('ports', index, { hostIp: e.target.value })}
                />
                <input
                  className="input"
                  data-test={`compose-host-port-${index + 1}`}
                  aria-label={t('aria.hostPort')}
                  placeholder={t('run.phPort')}
                  value={port.hostPort}
                  onChange={(e) => setList('ports', index, { hostPort: e.target.value })}
                />
                <span className="wsld__field">→</span>
                <input
                  className="input"
                  data-test={`compose-container-port-${index + 1}`}
                  aria-label={t('aria.containerPort')}
                  placeholder="80"
                  value={port.containerPort}
                  onChange={(e) => setList('ports', index, { containerPort: e.target.value })}
                />
                {/* The two words are the values wslc takes, so they stay as they are under either language */}
                <Picker
                  label={t('aria.protocol')}
                  testId={`compose-protocol-${index + 1}`}
                  value={port.protocol}
                  options={[
                    { value: 'tcp', label: 'tcp' },
                    { value: 'udp', label: 'udp' }
                  ]}
                  onChange={(next) => setList('ports', index, { protocol: next })}
                />
                <IconButton
                  icon="remove"
                  label={t('aria.removeRow')}
                  testId={`compose-drop-port-${index + 1}`}
                  onClick={() => dropList('ports', index)}
                />
              </div>
            ))}
            <button type="button" className="btn" data-test="compose-add-port" onClick={() => addList('ports')}>
              {t('btn.addPort')}
            </button>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('sec.filesystem')}</h3>
            {spec.volumes.map((volume, index) => (
              <div className="wsld__run-row" key={index}>
                <input
                  className="input"
                  data-test={`compose-vol-source-${index + 1}`}
                  aria-label={t('aria.volSource')}
                  placeholder={t('ph.volSource')}
                  value={volume.source}
                  onChange={(e) => setList('volumes', index, { source: e.target.value })}
                />
                <span className="wsld__field">→</span>
                <input
                  className="input"
                  data-test={`compose-vol-target-${index + 1}`}
                  aria-label={t('aria.volTarget')}
                  placeholder="/app"
                  value={volume.target}
                  onChange={(e) => setList('volumes', index, { target: e.target.value })}
                />
                <label className="wsld__check">
                  <input
                    type="checkbox"
                    data-test={`compose-read-only-${index + 1}`}
                    aria-label={t('chk.readOnly')}
                    checked={volume.readOnly}
                    onChange={(e) => setList('volumes', index, { readOnly: e.target.checked })}
                  />
                  <span>{t('chk.readOnly')}</span>
                </label>
                <IconButton
                  icon="remove"
                  label={t('aria.removeRow')}
                  testId={`compose-drop-vol-${index + 1}`}
                  onClick={() => dropList('volumes', index)}
                />
              </div>
            ))}
            <button type="button" className="btn" data-test="compose-add-vol" onClick={() => addList('volumes')}>
              {t('btn.addMount')}
            </button>
            {spec.tmpfsPaths.map((tmpfs, index) => (
              <div className="wsld__run-row" key={`t${index}`}>
                <input
                  className="input"
                  data-test={`compose-tmpfs-${index + 1}`}
                  aria-label={t('aria.tmpfs')}
                  placeholder={t('ph.tmpfs')}
                  value={tmpfs.path}
                  onChange={(e) => setList('tmpfsPaths', index, { path: e.target.value })}
                />
                <IconButton
                  icon="remove"
                  label={t('aria.removeRow')}
                  testId={`compose-drop-tmpfs-${index + 1}`}
                  onClick={() => dropList('tmpfsPaths', index)}
                />
              </div>
            ))}
            <button type="button" className="btn" data-test="compose-add-tmpfs" onClick={() => addList('tmpfsPaths')}>
              {t('btn.addTmpfs')}
            </button>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('sec.envLabels')}</h3>
            {spec.envVars.map((env, index) => (
              <div className="wsld__run-row" key={index}>
                <input
                  className="input"
                  data-test={`compose-env-key-${index + 1}`}
                  aria-label={t('aria.envKey')}
                  placeholder={t('aria.envKey')}
                  value={env.key}
                  onChange={(e) => setList('envVars', index, { key: e.target.value })}
                />
                <span className="wsld__field">=</span>
                <input
                  className="input"
                  data-test={`compose-env-value-${index + 1}`}
                  aria-label={t('aria.envValue')}
                  placeholder={t('ph.value')}
                  value={env.value}
                  onChange={(e) => setList('envVars', index, { value: e.target.value })}
                />
                <IconButton
                  icon="remove"
                  label={t('aria.removeRow')}
                  testId={`compose-drop-env-${index + 1}`}
                  onClick={() => dropList('envVars', index)}
                />
              </div>
            ))}
            <button type="button" className="btn" data-test="compose-add-env" onClick={() => addList('envVars')}>
              {t('btn.addEnv')}
            </button>
            <label className="wsld__run-field">
              <span className="wsld__field">{t('lbl.envFile')}</span>
              <input
                className="input"
                data-test="compose-env-file"
                aria-label={t('lbl.envFile')}
                value={spec.envFile}
                onChange={(e) => patch({ envFile: e.target.value })}
              />
            </label>
            {spec.labels.map((label, index) => (
              <div className="wsld__run-row" key={index}>
                <input
                  className="input"
                  data-test={`compose-label-key-${index + 1}`}
                  aria-label={t('aria.labelKey')}
                  placeholder={t('aria.labelKey')}
                  value={label.key}
                  onChange={(e) => setList('labels', index, { key: e.target.value })}
                />
                <span className="wsld__field">=</span>
                <input
                  className="input"
                  data-test={`compose-label-value-${index + 1}`}
                  aria-label={t('aria.labelValue')}
                  placeholder={t('ph.value')}
                  value={label.value}
                  onChange={(e) => setList('labels', index, { value: e.target.value })}
                />
                <IconButton
                  icon="remove"
                  label={t('aria.removeRow')}
                  testId={`compose-drop-label-${index + 1}`}
                  onClick={() => dropList('labels', index)}
                />
              </div>
            ))}
            <button type="button" className="btn" data-test="compose-add-label" onClick={() => addList('labels')}>
              {t('btn.addLabel')}
            </button>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('sec.resources')}</h3>
            <div className="wsld__run-grid">
              <label className="wsld__run-field">
                <span className="wsld__field">{t('lbl.cpus')}</span>
                <input className="input" data-test="compose-cpus" aria-label={t('lbl.cpus')} value={spec.cpus} onChange={(e) => patch({ cpus: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">{t('lbl.memory')}</span>
                <input className="input" data-test="compose-memory" aria-label={t('lbl.memory')} placeholder="512m" value={spec.memory} onChange={(e) => patch({ memory: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">{t('lbl.shmSize')}</span>
                <input className="input" data-test="compose-shm-size" aria-label={t('lbl.shmSize')} placeholder="64m" value={spec.shmSize} onChange={(e) => patch({ shmSize: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">{t('lbl.hostname')}</span>
                <input className="input" data-test="compose-hostname" aria-label={t('lbl.hostname')} value={spec.hostname} onChange={(e) => patch({ hostname: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">{t('lbl.network')}</span>
                <input className="input" data-test="compose-network" aria-label={t('lbl.network')} placeholder="host" value={spec.network} onChange={(e) => patch({ network: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">{t('lbl.user')}</span>
                <input className="input" data-test="compose-user" aria-label={t('lbl.user')} placeholder="1000:1000" value={spec.user} onChange={(e) => patch({ user: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">{t('lbl.workdir')}</span>
                <input className="input" data-test="compose-workdir" aria-label={t('lbl.workdir')} placeholder="/app" value={spec.workdir} onChange={(e) => patch({ workdir: e.target.value })} />
              </label>
            </div>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('fld.health')}</h3>
            <label className="wsld__run-field">
              <span className="wsld__field">{t('lbl.healthCmd')}</span>
              <input
                className="input"
                data-test="compose-health-cmd"
                aria-label={t('lbl.healthCmd')}
                placeholder="curl -f localhost"
                value={spec.healthCmd}
                onChange={(e) => patch({ healthCmd: e.target.value })}
              />
            </label>
            <div className="wsld__run-grid">
              <label className="wsld__run-field">
                <span className="wsld__field">{t('lbl.interval')}</span>
                <input className="input" data-test="compose-health-interval" aria-label={t('aria.interval')} placeholder="30s" value={spec.healthInterval} onChange={(e) => patch({ healthInterval: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">{t('lbl.timeout')}</span>
                <input className="input" data-test="compose-health-timeout" aria-label={t('aria.timeout')} placeholder="5s" value={spec.healthTimeout} onChange={(e) => patch({ healthTimeout: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">{t('lbl.retries')}</span>
                <input className="input" data-test="compose-health-retries" aria-label={t('aria.retries')} placeholder="3" value={spec.healthRetries} onChange={(e) => patch({ healthRetries: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">{t('lbl.startPeriod')}</span>
                <input className="input" data-test="compose-health-start" aria-label={t('aria.startPeriod')} placeholder="10s" value={spec.healthStartPeriod} onChange={(e) => patch({ healthStartPeriod: e.target.value })} />
              </label>
            </div>
            <label className="wsld__check">
              <input
                type="checkbox"
                data-test="compose-no-health"
                aria-label={t('chk.noHealth')}
                checked={spec.noHealthcheck}
                onChange={(e) => patch({ noHealthcheck: e.target.checked })}
              />
              <span>{t('chk.noHealth')}</span>
            </label>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('sec.extra')}</h3>
            <textarea
              className="input wsld__run-area"
              data-test="compose-extra"
              aria-label={t('sec.extra')}
              rows={2}
              placeholder={t('run.phExtra')}
              value={spec.extraArgs}
              onChange={(e) => patch({ extraArgs: e.target.value })}
            />
          </section>
        </div>

        <div className="wsld__run-side">
          <div className="wsld__run-cmd card">
            <h3 className="wsld__run-h">{t('sec.generated')}</h3>
            <pre className="wsld__run-text mono selectable" data-test="compose-cmd">
              {command}
            </pre>
            <div className="wsld__run-btns row--wrap">
              <button type="button" className="btn" data-test="compose-copy" title={t('run.tipCopy')} disabled={!canRun} onClick={() => void copy()}>
                {t('btn.copy')}
              </button>
              <button type="button" className="btn" data-test="compose-import" title={t('run.tipImport')} disabled={busy} onClick={() => void importFromClipboard()}>
                {t('btn.import')}
              </button>
              <button type="button" className="btn btn--primary" data-test="compose-run" disabled={busy || !canRun} onClick={execute}>
                {t('btn.run')}
              </button>
              {busy && (
                <button type="button" className="btn btn--danger" data-test="compose-kill" title={t('run.tipKill')} onClick={kill}>
                  {t('btn.kill')}
                </button>
              )}
              <button type="button" className="btn" data-test="compose-clear" title={t('run.tipClear')} disabled={busy} onClick={clearAll}>
                {t('btn.clear')}
              </button>
              {busy && (
                <span className="hint">
                  {t('run.executing')}
                  <span className="spinner" />
                </span>
              )}
            </div>
          </div>

          {issues.length > 0 && (
            <div className="wsld__run-issues" data-test="compose-issues">
              <div className="wsld__run-issues-head">{t('run.issuesHead')}</div>
              {issues.map((issue, index) => (
                <div className="wsld__run-issue" key={index}>
                  {say({ raw: describeRunIssue(issue) })}
                </div>
              ))}
            </div>
          )}

          {error !== null && <div className="wsld__bar wsld__bar--error error" data-test="compose-error">{say(error)}</div>}
          {notice !== null && <div className="wsld__bar wsld__bar--ok" data-test="compose-notice">{say(notice)}</div>}

          <div className="wsld__run-out">
            <h3 className="wsld__run-h">{t('sec.output')}</h3>
            <pre ref={box} className="wsld__logs wsld__run-pre mono selectable" data-test="compose-output">
              {executed ? output.join('\n') : t('run.outEmpty')}
            </pre>
          </div>

          <div className="wsld__run-history">
            <h3 className="wsld__run-h">{t('sec.history')}</h3>
            {history.length === 0 && <div className="hint wsld__empty" data-test="compose-history-empty">{t('run.historyEmpty')}</div>}
            <div className="wsld__run-hlist">
              {history.map((entry, index) => (
                <div className="wsld__run-hrow" key={`${entry.timeText}-${index}`}>
                  <span className="wsld__run-htime hint">{entry.timeText}</span>
                  <span className="wsld__run-hcmd mono">{entry.command}</span>
                  <IconButton
                    icon="restart"
                    label={t('run.tipRestore')}
                    testId={`compose-restore-${index + 1}`}
                    onClick={() => restore(entry)}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
