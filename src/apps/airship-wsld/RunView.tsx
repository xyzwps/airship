import { useCallback, useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react'
import { IconButton } from '@airship/app-kit'
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Spinner,
  Textarea
} from '@airship/components'
import type { AppApi } from '@airship/app-kit'
import { jobEvent, loadImages, nextJobId, type WslcChunk, type WslcExit, type WslcRunner } from './cli'
import { cleanWslcError, errorMessage } from './parse'
import { imageIsTagged, imageReference } from './model'
import { useUi, type Msg } from './lang'
import { useShellEvents } from './hooks'
import {
  PULL_POLICIES,
  RUN_FLAGS,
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
 * The `wslc run` page (the shadow of the RB book).
 *
 * The form is the single source of truth: the command, the validation, and the clickability are
 * all computed on the spot from the same RunSpec (RB-003/008). This page stays usable on machines
 * without wslc — filling the form, assembling the command, copying, and read-back never touch a
 * process; only pressing "Run here" ever speaks the missing-wslc sentence.
 *
 * Every control reads the same way: its name in the left column, the control in the right, and the
 * option it writes underneath — or beside the box, for a tick box. Those option strings are
 * `RUN_FLAGS` — the same constants `runArgs` emits — so a hint can never quote a flag the command
 * does not carry. The
 * accessible name keeps the whole sentence the booklets quote ("Container name (--name)"); splitting
 * it is a matter of painting, not of naming.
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
 * One field in the page's shape: name on the left, control on the right, option underneath.
 *
 * The two parts are emitted as siblings so the section's grid can give every name the same column
 * width; `inline` wraps them in a box instead, for a field that shares a line with its neighbours.
 * `htmlFor` turns the name into the click target of a checkbox that lives in the other column.
 * `flagRow` puts the option beside a tick box instead of under it — a 16px box under a whole line of
 * its own reads as sparse, and the option is short enough to travel with it.
 */
function Field({
  label,
  htmlFor,
  flag,
  flagRow,
  inline,
  children
}: {
  label: string
  htmlFor?: string
  flag?: string
  flagRow?: boolean
  inline?: boolean
  children: ReactNode
}): JSX.Element {
  const name = htmlFor ? (
    <Label htmlFor={htmlFor} className="wsld__fld-name">
      {label}
    </Label>
  ) : (
    <span className="wsld__fld-name">{label}</span>
  )
  const body = (
    <>
      {name}
      <div className={flagRow ? 'wsld__fld-ctl wsld__fld-ctl--row' : 'wsld__fld-ctl'}>
        {children}
        {flag ? <span className="wsld__fld-flag mono">{flag}</span> : null}
      </div>
    </>
  )
  return inline ? <div className="wsld__cell">{body}</div> : body
}

/** One cell inside a row: the same shape, boxed so it can share a line with its neighbours. */
function Cell({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <Field label={label} inline>
      {children}
    </Field>
  )
}

/** The row that grows a list: its own line under the blocks it adds, buttons at their own width. */
function Adds({ children }: { children: ReactNode }): JSX.Element {
  return <div className="wsld__run-adds">{children}</div>
}

/** A tick box in the field shape: the words flip it, the option they write rides along beside it. */
function CheckField({
  label,
  aria,
  flag,
  testId,
  checked,
  onChange,
  inline
}: {
  label: string
  /** The sentence a screen reader says, and the one the booklets quote */
  aria: string
  flag?: string
  testId?: string
  checked: boolean
  onChange: (checked: boolean) => void
  inline?: boolean
}): JSX.Element {
  const id = useId()
  return (
    <Field label={label} htmlFor={id} flag={flag} flagRow inline={inline}>
      <Checkbox
        id={id}
        data-test={testId}
        aria-label={aria}
        checked={checked}
        onCheckedChange={(next) => onChange(next === true)}
      />
    </Field>
  )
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

/** One line of cells inside a row block. */
function Cells({ children }: { children: ReactNode }): JSX.Element {
  return <div className="wsld__row-cells">{children}</div>
}

/**
 * One row of a list: its cells first, then the option the whole row writes and the key that drops
 * it on the last line — the row's content is what gets read, the bookkeeping goes underneath.
 */
function RowBlock({
  flag,
  testId,
  dropLabel,
  onDrop,
  children
}: {
  flag: string
  testId: string
  dropLabel: string
  onDrop: () => void
  children: ReactNode
}): JSX.Element {
  return (
    <div className="wsld__run-rowblock">
      {children}
      <div className="wsld__row-foot">
        <span className="wsld__fld-flag mono">{flag}</span>
        <IconButton icon="remove" label={dropLabel} testId={testId} onClick={onDrop} />
      </div>
    </div>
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

  /* The name column carries "name:"; the sentence a screen reader says keeps the option in brackets. */
  const colon = t('ui.colon')
  const fieldName = (key: string): string => `${t(key)}${colon}`
  const fieldAria = (key: string, flag?: string): string =>
    flag ? t('aria.field', { name: t(key), flag }) : t(key)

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
            <Field label={fieldName('fld.image')}>
              <Input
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
            </Field>
            <Field label={fieldName('lbl.name')} flag={RUN_FLAGS.name}>
              <Input
                data-test="compose-name"
                aria-label={fieldAria('lbl.name', RUN_FLAGS.name)}
                value={spec.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </Field>
            <CheckField
              label={t('chk.detach')}
              aria={fieldAria('chk.detach', RUN_FLAGS.detach)}
              flag={RUN_FLAGS.detach}
              testId="compose-detach"
              checked={spec.detach}
              onChange={(next) => patch({ detach: next })}
            />
            <CheckField
              label={t('chk.rm')}
              aria={fieldAria('chk.rm', RUN_FLAGS.rm)}
              flag={RUN_FLAGS.rm}
              testId="compose-rm"
              checked={spec.rm}
              onChange={(next) => patch({ rm: next })}
            />
            <CheckField
              label={t('chk.interactive')}
              aria={fieldAria('chk.interactive', RUN_FLAGS.interactive)}
              flag={RUN_FLAGS.interactive}
              testId="compose-interactive"
              checked={spec.interactive}
              onChange={(next) => patch({ interactive: next })}
            />
            <CheckField
              label={t('chk.tty')}
              aria={fieldAria('chk.tty', RUN_FLAGS.tty)}
              flag={RUN_FLAGS.tty}
              testId="compose-tty"
              checked={spec.tty}
              onChange={(next) => patch({ tty: next })}
            />
            <CheckField
              label={t('chk.publishAll')}
              aria={t('aria.publishAll')}
              flag={RUN_FLAGS.publishAll}
              testId="compose-publish-all"
              checked={spec.publishAll}
              onChange={(next) => patch({ publishAll: next })}
            />
            <Field label={fieldName('lbl.pullPolicy')} flag={RUN_FLAGS.pullPolicy}>
              {/* "No policy picked" is the empty value: the picker reads its own placeholder line,
                  which is exactly the sentence RB-035 pins (RB-003 leaves --pull off the command). */}
              <Picker
                label={fieldAria('lbl.pullPolicy', RUN_FLAGS.pullPolicy)}
                testId="compose-pull-policy"
                value={spec.pullPolicy}
                placeholder={t('opt.pullDefault')}
                options={[
                  { value: '', label: t('opt.pullDefault') },
                  ...PULL_POLICIES.map((policy) => ({ value: policy, label: policy }))
                ]}
                onChange={(next) => patch({ pullPolicy: next })}
              />
            </Field>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('sec.startup')}</h3>
            <Field label={fieldName('lbl.entrypoint')} flag={RUN_FLAGS.entrypoint}>
              <Input
                data-test="compose-entrypoint"
                aria-label={fieldAria('lbl.entrypoint', RUN_FLAGS.entrypoint)}
                value={spec.entrypoint}
                onChange={(e) => patch({ entrypoint: e.target.value })}
              />
            </Field>
            <Field label={fieldName('fld.command')}>
              <Input
                data-test="compose-command"
                aria-label={t('fld.command')}
                value={spec.command}
                onChange={(e) => patch({ command: e.target.value })}
              />
            </Field>
            <Field label={fieldName('aria.args')}>
              <Textarea
                className="wsld__run-area"
                data-test="compose-args"
                aria-label={t('aria.args')}
                rows={2}
                placeholder={t('run.phArgs')}
                value={spec.arguments}
                onChange={(e) => patch({ arguments: e.target.value })}
              />
            </Field>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('sec.ports')}</h3>
            {spec.ports.map((port, index) => (
              <RowBlock
                key={index}
                flag={RUN_FLAGS.port}
                testId={`compose-drop-port-${index + 1}`}
                dropLabel={t('aria.removeRow')}
                onDrop={() => dropList('ports', index)}
              >
                {/* The mapping itself leads; the two settings most rows leave alone come underneath. */}
                <Cells>
                  <Cell label={fieldName('aria.hostPort')}>
                    <Input
                      data-test={`compose-host-port-${index + 1}`}
                      aria-label={t('aria.hostPort')}
                      placeholder={t('run.phPort')}
                      value={port.hostPort}
                      onChange={(e) => setList('ports', index, { hostPort: e.target.value })}
                    />
                  </Cell>
                  <span className="wsld__row-sep">→</span>
                  <Cell label={fieldName('aria.containerPort')}>
                    <Input
                      data-test={`compose-container-port-${index + 1}`}
                      aria-label={t('aria.containerPort')}
                      placeholder="80"
                      value={port.containerPort}
                      onChange={(e) => setList('ports', index, { containerPort: e.target.value })}
                    />
                  </Cell>
                </Cells>
                <Cells>
                  <Cell label={fieldName('aria.bindIp')}>
                    <Input
                      data-test={`compose-host-ip-${index + 1}`}
                      aria-label={t('aria.bindIp')}
                      placeholder="127.0.0.1"
                      value={port.hostIp}
                      onChange={(e) => setList('ports', index, { hostIp: e.target.value })}
                    />
                  </Cell>
                  <Cell label={fieldName('aria.protocol')}>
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
                  </Cell>
                </Cells>
              </RowBlock>
            ))}
            <Adds>
              <Button type="button" variant="outline" data-test="compose-add-port" onClick={() => addList('ports')}>
                {t('btn.addPort')}
              </Button>
            </Adds>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('sec.filesystem')}</h3>
            {spec.volumes.map((volume, index) => (
              <RowBlock
                key={index}
                flag={RUN_FLAGS.volume}
                testId={`compose-drop-vol-${index + 1}`}
                dropLabel={t('aria.removeRow')}
                onDrop={() => dropList('volumes', index)}
              >
                <Cells>
                  <Cell label={fieldName('aria.volSource')}>
                    <Input
                      data-test={`compose-vol-source-${index + 1}`}
                      aria-label={t('aria.volSource')}
                      placeholder={t('ph.volSource')}
                      value={volume.source}
                      onChange={(e) => setList('volumes', index, { source: e.target.value })}
                    />
                  </Cell>
                  <span className="wsld__row-sep">→</span>
                  <Cell label={fieldName('aria.volTarget')}>
                    <Input
                      data-test={`compose-vol-target-${index + 1}`}
                      aria-label={t('aria.volTarget')}
                      placeholder="/app"
                      value={volume.target}
                      onChange={(e) => setList('volumes', index, { target: e.target.value })}
                    />
                  </Cell>
                  <CheckField
                    inline
                    label={t('chk.readOnly')}
                    aria={t('chk.readOnly')}
                    flag={RUN_FLAGS.readOnly}
                    testId={`compose-read-only-${index + 1}`}
                    checked={volume.readOnly}
                    onChange={(next) => setList('volumes', index, { readOnly: next })}
                  />
                </Cells>
              </RowBlock>
            ))}
            <Adds>
              <Button type="button" variant="outline" data-test="compose-add-vol" onClick={() => addList('volumes')}>
                {t('btn.addMount')}
              </Button>
            </Adds>
            {spec.tmpfsPaths.map((tmpfs, index) => (
              <RowBlock
                key={`t${index}`}
                flag={RUN_FLAGS.tmpfs}
                testId={`compose-drop-tmpfs-${index + 1}`}
                dropLabel={t('aria.removeRow')}
                onDrop={() => dropList('tmpfsPaths', index)}
              >
                <Cells>
                  <Cell label={fieldName('aria.tmpfs')}>
                    <Input
                      data-test={`compose-tmpfs-${index + 1}`}
                      aria-label={t('aria.tmpfs')}
                      placeholder={t('ph.tmpfs')}
                      value={tmpfs.path}
                      onChange={(e) => setList('tmpfsPaths', index, { path: e.target.value })}
                    />
                  </Cell>
                </Cells>
              </RowBlock>
            ))}
            <Adds>
              <Button type="button" variant="outline" data-test="compose-add-tmpfs" onClick={() => addList('tmpfsPaths')}>
                {t('btn.addTmpfs')}
              </Button>
            </Adds>
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('sec.envLabels')}</h3>
            {spec.envVars.map((env, index) => (
              <RowBlock
                key={index}
                flag={RUN_FLAGS.env}
                testId={`compose-drop-env-${index + 1}`}
                dropLabel={t('aria.removeRow')}
                onDrop={() => dropList('envVars', index)}
              >
                <Cells>
                  <Cell label={fieldName('aria.envKey')}>
                    <Input
                      data-test={`compose-env-key-${index + 1}`}
                      aria-label={t('aria.envKey')}
                      value={env.key}
                      onChange={(e) => setList('envVars', index, { key: e.target.value })}
                    />
                  </Cell>
                  <span className="wsld__row-sep">=</span>
                  <Cell label={fieldName('aria.envValue')}>
                    <Input
                      data-test={`compose-env-value-${index + 1}`}
                      aria-label={t('aria.envValue')}
                      value={env.value}
                      onChange={(e) => setList('envVars', index, { value: e.target.value })}
                    />
                  </Cell>
                </Cells>
              </RowBlock>
            ))}
            <Adds>
              <Button type="button" variant="outline" data-test="compose-add-env" onClick={() => addList('envVars')}>
                {t('btn.addEnv')}
              </Button>
            </Adds>
            <Field label={fieldName('lbl.envFile')} flag={RUN_FLAGS.envFile}>
              <Input
                data-test="compose-env-file"
                aria-label={fieldAria('lbl.envFile', RUN_FLAGS.envFile)}
                value={spec.envFile}
                onChange={(e) => patch({ envFile: e.target.value })}
              />
            </Field>
            {spec.labels.map((label, index) => (
              <RowBlock
                key={`l${index}`}
                flag={RUN_FLAGS.label}
                testId={`compose-drop-label-${index + 1}`}
                dropLabel={t('aria.removeRow')}
                onDrop={() => dropList('labels', index)}
              >
                <Cells>
                  <Cell label={fieldName('aria.labelKey')}>
                    <Input
                      data-test={`compose-label-key-${index + 1}`}
                      aria-label={t('aria.labelKey')}
                      value={label.key}
                      onChange={(e) => setList('labels', index, { key: e.target.value })}
                    />
                  </Cell>
                  <span className="wsld__row-sep">=</span>
                  <Cell label={fieldName('aria.labelValue')}>
                    <Input
                      data-test={`compose-label-value-${index + 1}`}
                      aria-label={t('aria.labelValue')}
                      value={label.value}
                      onChange={(e) => setList('labels', index, { value: e.target.value })}
                    />
                  </Cell>
                </Cells>
              </RowBlock>
            ))}
            <Adds>
              <Button type="button" variant="outline" data-test="compose-add-label" onClick={() => addList('labels')}>
                {t('btn.addLabel')}
              </Button>
            </Adds>
          </section>

          <section className="wsld__run-sec wsld__run-sec--2">
            <h3 className="wsld__run-h">{t('sec.resources')}</h3>
            <Field label={fieldName('lbl.cpus')} flag={RUN_FLAGS.cpus}>
              <Input
                data-test="compose-cpus"
                aria-label={fieldAria('lbl.cpus', RUN_FLAGS.cpus)}
                placeholder="2"
                value={spec.cpus}
                onChange={(e) => patch({ cpus: e.target.value })}
              />
            </Field>
            <Field label={fieldName('lbl.memory')} flag={RUN_FLAGS.memory}>
              <Input
                data-test="compose-memory"
                aria-label={fieldAria('lbl.memory', RUN_FLAGS.memory)}
                placeholder="512m"
                value={spec.memory}
                onChange={(e) => patch({ memory: e.target.value })}
              />
            </Field>
            <Field label={fieldName('lbl.shmSize')} flag={RUN_FLAGS.shmSize}>
              <Input
                data-test="compose-shm-size"
                aria-label={fieldAria('lbl.shmSize', RUN_FLAGS.shmSize)}
                placeholder="64m"
                value={spec.shmSize}
                onChange={(e) => patch({ shmSize: e.target.value })}
              />
            </Field>
            <Field label={fieldName('lbl.hostname')} flag={RUN_FLAGS.hostname}>
              <Input
                data-test="compose-hostname"
                aria-label={fieldAria('lbl.hostname', RUN_FLAGS.hostname)}
                value={spec.hostname}
                onChange={(e) => patch({ hostname: e.target.value })}
              />
            </Field>
            <Field label={fieldName('lbl.network')} flag={RUN_FLAGS.network}>
              <Input
                data-test="compose-network"
                aria-label={fieldAria('lbl.network', RUN_FLAGS.network)}
                placeholder="host"
                value={spec.network}
                onChange={(e) => patch({ network: e.target.value })}
              />
            </Field>
            <Field label={fieldName('lbl.user')} flag={RUN_FLAGS.user}>
              <Input
                data-test="compose-user"
                aria-label={fieldAria('lbl.user', RUN_FLAGS.user)}
                placeholder="1000:1000"
                value={spec.user}
                onChange={(e) => patch({ user: e.target.value })}
              />
            </Field>
            <Field label={fieldName('lbl.workdir')} flag={RUN_FLAGS.workdir}>
              <Input
                data-test="compose-workdir"
                aria-label={fieldAria('lbl.workdir', RUN_FLAGS.workdir)}
                placeholder="/app"
                value={spec.workdir}
                onChange={(e) => patch({ workdir: e.target.value })}
              />
            </Field>
          </section>

          <section className="wsld__run-sec wsld__run-sec--2">
            <h3 className="wsld__run-h">{t('fld.health')}</h3>
            <Field label={fieldName('lbl.healthCmd')} flag={RUN_FLAGS.healthCmd}>
              <Input
                data-test="compose-health-cmd"
                aria-label={fieldAria('lbl.healthCmd', RUN_FLAGS.healthCmd)}
                placeholder="curl -f localhost"
                value={spec.healthCmd}
                onChange={(e) => patch({ healthCmd: e.target.value })}
              />
            </Field>
            <Field label={fieldName('lbl.interval')} flag={RUN_FLAGS.healthInterval}>
              <Input
                data-test="compose-health-interval"
                aria-label={t('aria.interval')}
                placeholder="30s"
                value={spec.healthInterval}
                onChange={(e) => patch({ healthInterval: e.target.value })}
              />
            </Field>
            <Field label={fieldName('lbl.timeout')} flag={RUN_FLAGS.healthTimeout}>
              <Input
                data-test="compose-health-timeout"
                aria-label={t('aria.timeout')}
                placeholder="5s"
                value={spec.healthTimeout}
                onChange={(e) => patch({ healthTimeout: e.target.value })}
              />
            </Field>
            <Field label={fieldName('lbl.retries')} flag={RUN_FLAGS.healthRetries}>
              <Input
                data-test="compose-health-retries"
                aria-label={t('aria.retries')}
                placeholder="3"
                value={spec.healthRetries}
                onChange={(e) => patch({ healthRetries: e.target.value })}
              />
            </Field>
            <Field label={fieldName('lbl.startPeriod')} flag={RUN_FLAGS.healthStartPeriod}>
              <Input
                data-test="compose-health-start"
                aria-label={t('aria.startPeriod')}
                placeholder="10s"
                value={spec.healthStartPeriod}
                onChange={(e) => patch({ healthStartPeriod: e.target.value })}
              />
            </Field>
            <CheckField
              label={t('chk.noHealth')}
              aria={t('chk.noHealth')}
              flag={RUN_FLAGS.noHealthcheck}
              testId="compose-no-health"
              checked={spec.noHealthcheck}
              onChange={(next) => patch({ noHealthcheck: next })}
            />
          </section>

          <section className="wsld__run-sec">
            <h3 className="wsld__run-h">{t('sec.extra')}</h3>
            <Textarea
              className="wsld__run-area"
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
          <Card className="wsld__run-cmd">
            <CardHeader className="wsld__run-cmd-head">
              <CardTitle className="wsld__run-h">{t('sec.generated')}</CardTitle>
            </CardHeader>
            <CardContent className="wsld__run-cmd-body">
              <pre className="wsld__run-text mono selectable" data-test="compose-cmd">
                {command}
              </pre>
              <Separator className="wsld__run-rule" />
              <div className="wsld__run-btns">
                <Button type="button" variant="outline" data-test="compose-copy" title={t('run.tipCopy')} disabled={!canRun} onClick={() => void copy()}>
                  {t('btn.copy')}
                </Button>
                <Button type="button" variant="outline" data-test="compose-import" title={t('run.tipImport')} disabled={busy} onClick={() => void importFromClipboard()}>
                  {t('btn.import')}
                </Button>
                <Button type="button" variant="outline" data-test="compose-clear" title={t('run.tipClear')} disabled={busy} onClick={clearAll}>
                  {t('btn.clear')}
                </Button>
                <span className="spacer" />
                {busy ? (
                  <span className="hint">
                    {t('run.executing')}
                    <Spinner className="wsld__busy" label={t('run.executing')} />
                  </span>
                ) : null}
                {busy ? (
                  <Button type="button" variant="destructive" data-test="compose-kill" title={t('run.tipKill')} onClick={kill}>
                    {t('btn.kill')}
                  </Button>
                ) : null}
                <Button type="button" data-test="compose-run" disabled={busy || !canRun} onClick={execute}>
                  {t('btn.run')}
                </Button>
              </div>
            </CardContent>
          </Card>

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
