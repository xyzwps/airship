import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { IconButton } from '@airship/sdk'
import type { AppApi } from '@airship/contract'
import { WSLC_MISSING, jobEvent, loadImages, nextJobId, type WslcChunk, type WslcExit, type WslcRunner } from './cli'
import { cleanWslcError, errorMessage } from './parse'
import { imageIsTagged, imageReference } from './model'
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
 */

const COPY_OK = 'Command copied to the clipboard.'
const COPY_FAIL = 'Copying to the clipboard failed; select the command text by hand.'
const CLIP_EMPTY = 'No text on the clipboard — copy a wslc run command first.'
const NOT_RUN = 'This is not a wslc run command, so it cannot be read back.'
const IMPORTED = 'Command read back from the clipboard; keep editing it in the form.'
const FROM_HISTORY = 'Command read back from the run history; keep editing it in the form.'
const RESTORE_BUSY = 'Still executing; cancel or wait for it to finish before restoring from history.'
const RUNNING = 'Executing…'
const KILLED = 'The wslc process was killed; a container running in the foreground may have exited with it — check the Containers page.'
const OUT_EMPTY = 'After a run, the wslc output shows up here.'
const HISTORY_EMPTY = 'No command has been run here yet. Executed commands stay here, newest first, up to 100.'
const ISSUES_HEAD = 'Still missing before this can run:'
const RAN_NO_ID = 'Container started (no ID captured; check the Containers page).'

const TIP_KILL = 'Kill the wslc process (containers already running in the background are not stopped by this; manage them on the Containers page)'
const TIP_RESTORE = 'Fill this command back into the form and keep editing'
const TIP_CLEAR = 'Clear the whole form in one click, back to its initial state'
const TIP_IMPORT = 'Read the wslc run command from the clipboard back into the form and keep editing'
const TIP_COPY = 'Copy this command to the clipboard, ready to paste into a terminal'

const PH_IMAGE = 'Pick from this machine\'s images, or type a reference, e.g. redis:7'
const PH_PORT = 'e.g. 8080 or 8000-8010'
const PH_ARGS = 'Split on spaces; quote fragments that contain spaces'
const PH_EXTRA = 'e.g. --gpus all --dns 8.8.8.8'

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

export function RunView({ api, runner }: Props): JSX.Element {
  const [spec, setSpec] = useState<RunSpec>(emptyRunSpec)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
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
      setNotice(COPY_OK)
      setError('')
    } catch {
      setNotice('')
      setError(COPY_FAIL)
    }
  }

  const importFromClipboard = async (): Promise<void> => {
    if (busyRef.current) return
    let text = ''
    try {
      text = await clipboardFace().readText()
    } catch (err) {
      setError(errorMessage(err))
      return
    }
    if (text.trim().length === 0) {
      setNotice('')
      setError(CLIP_EMPTY)
      return
    }
    const parsed = tryParseRun(text)
    if (parsed === null) {
      // Anything unintelligible leaves the form untouched (RB-029)
      setNotice('')
      setError(NOT_RUN)
      return
    }
    setSpec(parsed)
    setNotice(IMPORTED)
    setError('')
  }

  /* ---------------- in-place execution (RB-020~024, 042) ---------------- */

  const execute = (): void => {
    if (busyRef.current || !canRun) return
    if (runner === null) {
      // The form stays usable; only this step says this sentence; a run that never started does not count and does not enter history
      setNotice('')
      setError(WSLC_MISSING)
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
    setNotice('')
    setError('')

    void runner.start(jobId, runArgs(spec)).catch((err: unknown) => {
      job.current = null
      busyRef.current = false
      setBusy(false)
      setError(errorMessage(err))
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
    setNotice('')
    setError('')
  }

  const restore = (entry: RunHistoryEntry): void => {
    if (busyRef.current) {
      setNotice('')
      setError(RESTORE_BUSY)
      return
    }
    const parsed = tryParseRun(entry.command)
    if (parsed === null) {
      setNotice('')
      setError(NOT_RUN)
      return
    }
    setSpec(parsed)
    setNotice(FROM_HISTORY)
    setError('')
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
      setNotice(KILLED)
      return
    }
    if (exit.code !== 0) {
      setError(cleanWslcError(stderrRaw.current))
      return
    }
    if (current.detach) {
      const id = stdoutRaw.current
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line.length > 0)
      setNotice(id ? `Container ${id} is running; check the Containers page.` : RAN_NO_ID)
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
            <h3 className="wsld__run-h">Basic info</h3>
            <label className="wsld__run-field">
              <span className="wsld__field">Image</span>
              <input
                className="input"
                data-test="compose-image"
                aria-label="Image"
                placeholder={PH_IMAGE}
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
              <span className="wsld__field">Container name (--name)</span>
              <input
                className="input"
                data-test="compose-name"
                aria-label="Container name (--name)"
                value={spec.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <div className="wsld__run-checks">
              <label className="wsld__check">
                <input
                  type="checkbox"
                  data-test="compose-detach"
                  aria-label="Run in background (-d)"
                  checked={spec.detach}
                  onChange={(e) => patch({ detach: e.target.checked })}
                />
                <span>Run in background (-d)</span>
              </label>
              <label className="wsld__check">
                <input
                  type="checkbox"
                  data-test="compose-rm"
                  aria-label="Auto-remove after stop (--rm)"
                  checked={spec.rm}
                  onChange={(e) => patch({ rm: e.target.checked })}
                />
                <span>Auto-remove after stop (--rm)</span>
              </label>
              <label className="wsld__check">
                <input
                  type="checkbox"
                  data-test="compose-interactive"
                  aria-label="Keep stdin open (-i)"
                  checked={spec.interactive}
                  onChange={(e) => patch({ interactive: e.target.checked })}
                />
                <span>Keep stdin open (-i)</span>
              </label>
              <label className="wsld__check">
                <input
                  type="checkbox"
                  data-test="compose-tty"
                  aria-label="Allocate a pseudo-TTY (-t)"
                  checked={spec.tty}
                  onChange={(e) => patch({ tty: e.target.checked })}
                />
                <span>Allocate a pseudo-TTY (-t)</span>
              </label>
              <label className="wsld__check">
                <input
                  type="checkbox"
                  data-test="compose-publish-all"
                  aria-label="Publish all ports the image exposes (-P)"
                  checked={spec.publishAll}
                  onChange={(e) => patch({ publishAll: e.target.checked })}
                />
                <span>Publish all ports (-P)</span>
              </label>
            </div>
            <label className="wsld__run-field">
              <span className="wsld__field">Pull policy (--pull)</span>
              <select
                className="select"
                data-test="compose-pull-policy"
                aria-label="Pull policy (--pull)"
                value={spec.pullPolicy}
                onChange={(e) => patch({ pullPolicy: e.target.value })}
              >
                <option value="">Default (pull only if missing)</option>
                {PULL_POLICIES.map((policy) => (
                  <option key={policy} value={policy}>
                    {policy}
                  </option>
                ))}
              </select>
            </label>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">Startup command</h3>
            <label className="wsld__run-field">
              <span className="wsld__field">Entrypoint (--entrypoint)</span>
              <input
                className="input"
                data-test="compose-entrypoint"
                aria-label="Entrypoint (--entrypoint)"
                value={spec.entrypoint}
                onChange={(e) => patch({ entrypoint: e.target.value })}
              />
            </label>
            <label className="wsld__run-field">
              <span className="wsld__field">Command</span>
              <input
                className="input"
                data-test="compose-command"
                aria-label="Command"
                value={spec.command}
                onChange={(e) => patch({ command: e.target.value })}
              />
            </label>
            <textarea
              className="input wsld__run-area"
              data-test="compose-args"
              aria-label="Arguments"
              rows={2}
              placeholder={PH_ARGS}
              value={spec.arguments}
              onChange={(e) => patch({ arguments: e.target.value })}
            />
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">Port mapping</h3>
            {spec.ports.map((port, index) => (
              <div className="wsld__run-row" key={index}>
                <input
                  className="input"
                  data-test={`compose-host-ip-${index + 1}`}
                  aria-label="Bind IP"
                  placeholder="127.0.0.1"
                  value={port.hostIp}
                  onChange={(e) => setList('ports', index, { hostIp: e.target.value })}
                />
                <input
                  className="input"
                  data-test={`compose-host-port-${index + 1}`}
                  aria-label="Host port"
                  placeholder={PH_PORT}
                  value={port.hostPort}
                  onChange={(e) => setList('ports', index, { hostPort: e.target.value })}
                />
                <span className="wsld__field">→</span>
                <input
                  className="input"
                  data-test={`compose-container-port-${index + 1}`}
                  aria-label="Container port"
                  placeholder="80"
                  value={port.containerPort}
                  onChange={(e) => setList('ports', index, { containerPort: e.target.value })}
                />
                <select
                  className="select"
                  data-test={`compose-protocol-${index + 1}`}
                  aria-label="Protocol"
                  value={port.protocol}
                  onChange={(e) => setList('ports', index, { protocol: e.target.value })}
                >
                  <option value="tcp">tcp</option>
                  <option value="udp">udp</option>
                </select>
                <IconButton
                  icon="remove"
                  label="Remove this row"
                  testId={`compose-drop-port-${index + 1}`}
                  onClick={() => dropList('ports', index)}
                />
              </div>
            ))}
            <button type="button" className="btn" data-test="compose-add-port" onClick={() => addList('ports')}>
              Add port
            </button>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">Filesystem</h3>
            {spec.volumes.map((volume, index) => (
              <div className="wsld__run-row" key={index}>
                <input
                  className="input"
                  data-test={`compose-vol-source-${index + 1}`}
                  aria-label="Source (host path or volume name)"
                  placeholder="Source: host path or volume name"
                  value={volume.source}
                  onChange={(e) => setList('volumes', index, { source: e.target.value })}
                />
                <span className="wsld__field">→</span>
                <input
                  className="input"
                  data-test={`compose-vol-target-${index + 1}`}
                  aria-label="Container path"
                  placeholder="/app"
                  value={volume.target}
                  onChange={(e) => setList('volumes', index, { target: e.target.value })}
                />
                <label className="wsld__check">
                  <input
                    type="checkbox"
                    data-test={`compose-read-only-${index + 1}`}
                    aria-label="Read-only"
                    checked={volume.readOnly}
                    onChange={(e) => setList('volumes', index, { readOnly: e.target.checked })}
                  />
                  <span>Read-only</span>
                </label>
                <IconButton
                  icon="remove"
                  label="Remove this row"
                  testId={`compose-drop-vol-${index + 1}`}
                  onClick={() => dropList('volumes', index)}
                />
              </div>
            ))}
            <button type="button" className="btn" data-test="compose-add-vol" onClick={() => addList('volumes')}>
              Add mount
            </button>
            {spec.tmpfsPaths.map((tmpfs, index) => (
              <div className="wsld__run-row" key={`t${index}`}>
                <input
                  className="input"
                  data-test={`compose-tmpfs-${index + 1}`}
                  aria-label="tmpfs path"
                  placeholder="tmpfs path, e.g. /tmp"
                  value={tmpfs.path}
                  onChange={(e) => setList('tmpfsPaths', index, { path: e.target.value })}
                />
                <IconButton
                  icon="remove"
                  label="Remove this row"
                  testId={`compose-drop-tmpfs-${index + 1}`}
                  onClick={() => dropList('tmpfsPaths', index)}
                />
              </div>
            ))}
            <button type="button" className="btn" data-test="compose-add-tmpfs" onClick={() => addList('tmpfsPaths')}>
              Add tmpfs
            </button>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">Environment & labels</h3>
            {spec.envVars.map((env, index) => (
              <div className="wsld__run-row" key={index}>
                <input
                  className="input"
                  data-test={`compose-env-key-${index + 1}`}
                  aria-label="Variable name"
                  placeholder="Variable name"
                  value={env.key}
                  onChange={(e) => setList('envVars', index, { key: e.target.value })}
                />
                <span className="wsld__field">=</span>
                <input
                  className="input"
                  data-test={`compose-env-value-${index + 1}`}
                  aria-label="Variable value"
                  placeholder="Value"
                  value={env.value}
                  onChange={(e) => setList('envVars', index, { value: e.target.value })}
                />
                <IconButton
                  icon="remove"
                  label="Remove this row"
                  testId={`compose-drop-env-${index + 1}`}
                  onClick={() => dropList('envVars', index)}
                />
              </div>
            ))}
            <button type="button" className="btn" data-test="compose-add-env" onClick={() => addList('envVars')}>
              Add environment variable
            </button>
            <label className="wsld__run-field">
              <span className="wsld__field">Env file (--env-file)</span>
              <input
                className="input"
                data-test="compose-env-file"
                aria-label="Env file (--env-file)"
                value={spec.envFile}
                onChange={(e) => patch({ envFile: e.target.value })}
              />
            </label>
            {spec.labels.map((label, index) => (
              <div className="wsld__run-row" key={index}>
                <input
                  className="input"
                  data-test={`compose-label-key-${index + 1}`}
                  aria-label="Label key"
                  placeholder="Label key"
                  value={label.key}
                  onChange={(e) => setList('labels', index, { key: e.target.value })}
                />
                <span className="wsld__field">=</span>
                <input
                  className="input"
                  data-test={`compose-label-value-${index + 1}`}
                  aria-label="Label value"
                  placeholder="Value"
                  value={label.value}
                  onChange={(e) => setList('labels', index, { value: e.target.value })}
                />
                <IconButton
                  icon="remove"
                  label="Remove this row"
                  testId={`compose-drop-label-${index + 1}`}
                  onClick={() => dropList('labels', index)}
                />
              </div>
            ))}
            <button type="button" className="btn" data-test="compose-add-label" onClick={() => addList('labels')}>
              Add label
            </button>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">Resources & network</h3>
            <div className="wsld__run-grid">
              <label className="wsld__run-field">
                <span className="wsld__field">CPU count (--cpus)</span>
                <input className="input" data-test="compose-cpus" aria-label="CPU count (--cpus)" value={spec.cpus} onChange={(e) => patch({ cpus: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">Memory limit (-m)</span>
                <input className="input" data-test="compose-memory" aria-label="Memory limit (-m)" placeholder="512m" value={spec.memory} onChange={(e) => patch({ memory: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">Shared memory (--shm-size)</span>
                <input className="input" data-test="compose-shm-size" aria-label="Shared memory (--shm-size)" placeholder="64m" value={spec.shmSize} onChange={(e) => patch({ shmSize: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">Hostname (-h)</span>
                <input className="input" data-test="compose-hostname" aria-label="Hostname (-h)" value={spec.hostname} onChange={(e) => patch({ hostname: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">Network (--network)</span>
                <input className="input" data-test="compose-network" aria-label="Network (--network)" placeholder="host" value={spec.network} onChange={(e) => patch({ network: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">User (-u)</span>
                <input className="input" data-test="compose-user" aria-label="User (-u)" placeholder="1000:1000" value={spec.user} onChange={(e) => patch({ user: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">Workdir (-w)</span>
                <input className="input" data-test="compose-workdir" aria-label="Workdir (-w)" placeholder="/app" value={spec.workdir} onChange={(e) => patch({ workdir: e.target.value })} />
              </label>
            </div>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">Health check</h3>
            <label className="wsld__run-field">
              <span className="wsld__field">Check command (--health-cmd)</span>
              <input
                className="input"
                data-test="compose-health-cmd"
                aria-label="Check command (--health-cmd)"
                placeholder="curl -f localhost"
                value={spec.healthCmd}
                onChange={(e) => patch({ healthCmd: e.target.value })}
              />
            </label>
            <div className="wsld__run-grid">
              <label className="wsld__run-field">
                <span className="wsld__field">Interval</span>
                <input className="input" data-test="compose-health-interval" aria-label="Health check interval" placeholder="30s" value={spec.healthInterval} onChange={(e) => patch({ healthInterval: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">Timeout</span>
                <input className="input" data-test="compose-health-timeout" aria-label="Health check timeout" placeholder="5s" value={spec.healthTimeout} onChange={(e) => patch({ healthTimeout: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">Retries</span>
                <input className="input" data-test="compose-health-retries" aria-label="Health check retries" placeholder="3" value={spec.healthRetries} onChange={(e) => patch({ healthRetries: e.target.value })} />
              </label>
              <label className="wsld__run-field">
                <span className="wsld__field">Start period</span>
                <input className="input" data-test="compose-health-start" aria-label="Health check start period" placeholder="10s" value={spec.healthStartPeriod} onChange={(e) => patch({ healthStartPeriod: e.target.value })} />
              </label>
            </div>
            <label className="wsld__check">
              <input
                type="checkbox"
                data-test="compose-no-health"
                aria-label="Disable the image's built-in health check"
                checked={spec.noHealthcheck}
                onChange={(e) => patch({ noHealthcheck: e.target.checked })}
              />
              <span>Disable the image's built-in health check</span>
            </label>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">Extra arguments (appended verbatim)</h3>
            <textarea
              className="input wsld__run-area"
              data-test="compose-extra"
              aria-label="Extra arguments (appended verbatim)"
              rows={2}
              placeholder={PH_EXTRA}
              value={spec.extraArgs}
              onChange={(e) => patch({ extraArgs: e.target.value })}
            />
          </section>
        </div>

        <div className="wsld__run-side">
          <div className="wsld__run-cmd card">
            <h3 className="wsld__run-h">Generated command</h3>
            <pre className="wsld__run-text mono selectable" data-test="compose-cmd">
              {command}
            </pre>
            <div className="wsld__run-btns row--wrap">
              <button type="button" className="btn" data-test="compose-copy" title={TIP_COPY} disabled={!canRun} onClick={() => void copy()}>
                Copy
              </button>
              <button type="button" className="btn" data-test="compose-import" title={TIP_IMPORT} disabled={busy} onClick={() => void importFromClipboard()}>
                Paste & edit
              </button>
              <button type="button" className="btn btn--primary" data-test="compose-run" disabled={busy || !canRun} onClick={execute}>
                Run here
              </button>
              {busy && (
                <button type="button" className="btn btn--danger" data-test="compose-kill" title={TIP_KILL} onClick={kill}>
                  Kill
                </button>
              )}
              <button type="button" className="btn" data-test="compose-clear" title={TIP_CLEAR} disabled={busy} onClick={clearAll}>
                Clear
              </button>
              {busy && (
                <span className="hint">
                  {RUNNING}
                  <span className="spinner" />
                </span>
              )}
            </div>
          </div>

          {issues.length > 0 && (
            <div className="wsld__run-issues" data-test="compose-issues">
              <div className="wsld__run-issues-head">{ISSUES_HEAD}</div>
              {issues.map((issue, index) => (
                <div className="wsld__run-issue" key={index}>
                  {describeRunIssue(issue)}
                </div>
              ))}
            </div>
          )}

          {error.length > 0 && <div className="wsld__bar wsld__bar--error error" data-test="compose-error">{error}</div>}
          {notice.length > 0 && <div className="wsld__bar wsld__bar--ok" data-test="compose-notice">{notice}</div>}

          <div className="wsld__run-out">
            <h3 className="wsld__run-h">Run output</h3>
            <pre ref={box} className="wsld__logs wsld__run-pre mono selectable" data-test="compose-output">
              {executed ? output.join('\n') : OUT_EMPTY}
            </pre>
          </div>

          <div className="wsld__run-history">
            <h3 className="wsld__run-h">Run history</h3>
            {history.length === 0 && <div className="hint wsld__empty" data-test="compose-history-empty">{HISTORY_EMPTY}</div>}
            <div className="wsld__run-hlist">
              {history.map((entry, index) => (
                <div className="wsld__run-hrow" key={`${entry.timeText}-${index}`}>
                  <span className="wsld__run-htime hint">{entry.timeText}</span>
                  <span className="wsld__run-hcmd mono">{entry.command}</span>
                  <IconButton
                    icon="restart"
                    label={TIP_RESTORE}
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
