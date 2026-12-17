/**
 * The pure-function layer of `wslc run` command composing (the shadow of the RB book).
 *
 * All four pieces touch neither the UI nor processes:
 *   - `runArgs` assembles the form into a process-argument array (the assembly order is fixed, see
 *     airship-wsld-run.md RB-005);
 *   - `runCommand` assembles the one line humans copy (same source as the argument array — there is
 *     no "preview one thing, run another");
 *   - `validateRunSpec` lists every problem at once; copy and in-place execution share this one validity check;
 *   - `tryParseRun` reads an existing `wslc run` back into the form; unrecognized options go, whole, into "Extra arguments".
 *
 * Tokenizing and quoting are implemented as an inverse pair following CommandLineToArgvW semantics
 * (tokenize is quote's inverse function), guaranteeing display → copy → read-back → re-display is
 * byte-identical (RB-034). The original implementation of these semantics lives in wslc-desktop's
 * RunCommandBuilder.cs; the observational basis is in its docs/notes/run-command.md.
 */

/* ---------------- form shape ---------------- */

export interface PortRow {
  hostIp: string
  hostPort: string
  containerPort: string
  /** tcp or udp; the UI offers exactly these two options */
  protocol: string
}

export interface VolumeRow {
  source: string
  target: string
  readOnly: boolean
}

export interface EnvRow {
  key: string
  value: string
}

export interface LabelRow {
  key: string
  value: string
}

export interface PathRow {
  path: string
}

/** The full editable state of one wslc run being composed. Every field follows "leave it empty = do not emit the option" (detach excepted: checked by default) */
export interface RunSpec {
  image: string
  name: string
  detach: boolean
  rm: boolean
  publishAll: boolean
  interactive: boolean
  tty: boolean
  /** Empty string = do not send --pull, let wslc's own default (missing) apply */
  pullPolicy: string
  entrypoint: string
  command: string
  /** Arguments after the command, kept as one raw text block: split on whitespace, quote fragments that contain spaces */
  arguments: string
  hostname: string
  network: string
  cpus: string
  memory: string
  shmSize: string
  workdir: string
  user: string
  envFile: string
  healthCmd: string
  healthInterval: string
  healthTimeout: string
  healthRetries: string
  healthStartPeriod: string
  noHealthcheck: boolean
  /** Extra arguments passed through verbatim (tokenized with quote-aware rules) */
  extraArgs: string
  ports: PortRow[]
  volumes: VolumeRow[]
  envVars: EnvRow[]
  labels: LabelRow[]
  tmpfsPaths: PathRow[]
}

export const emptyRunSpec = (): RunSpec => ({
  image: '',
  name: '',
  detach: true,
  rm: false,
  publishAll: false,
  interactive: false,
  tty: false,
  pullPolicy: '',
  entrypoint: '',
  command: '',
  arguments: '',
  hostname: '',
  network: '',
  cpus: '',
  memory: '',
  shmSize: '',
  workdir: '',
  user: '',
  envFile: '',
  healthCmd: '',
  healthInterval: '',
  healthTimeout: '',
  healthRetries: '',
  healthStartPeriod: '',
  noHealthcheck: false,
  extraArgs: '',
  ports: [],
  volumes: [],
  envVars: [],
  labels: [],
  tmpfsPaths: []
})

export const newPortRow = (): PortRow => ({ hostIp: '', hostPort: '', containerPort: '', protocol: 'tcp' })
export const newVolumeRow = (): VolumeRow => ({ source: '', target: '', readOnly: false })
export const newEnvRow = (): EnvRow => ({ key: '', value: '' })
export const newLabelRow = (): LabelRow => ({ key: '', value: '' })
export const newPathRow = (): PathRow => ({ path: '' })

/** The three explicit `--pull` values; the UI's "Default" = none of these */
export const PULL_POLICIES = ['always', 'missing', 'never'] as const

/**
 * Every option this screen can write, spelled once.
 *
 * `runArgs` emits these and the form prints the same strings under each control, so a hint line can
 * never quote a flag the command does not actually carry. The read-back side keeps its own wider
 * table (`VALUE_FLAGS`): it must also accept the long and short spellings this form never emits.
 */
export const RUN_FLAGS = {
  detach: '-d',
  interactive: '-i',
  tty: '-t',
  rm: '--rm',
  publishAll: '-P',
  pullPolicy: '--pull',
  name: '--name',
  hostname: '-h',
  network: '--network',
  cpus: '--cpus',
  memory: '-m',
  shmSize: '--shm-size',
  workdir: '-w',
  user: '-u',
  env: '-e',
  envFile: '--env-file',
  label: '-l',
  port: '-p',
  entrypoint: '--entrypoint',
  tmpfs: '--tmpfs',
  volume: '-v',
  readOnly: ':ro',
  healthCmd: '--health-cmd',
  healthInterval: '--health-interval',
  healthTimeout: '--health-timeout',
  healthRetries: '--health-retries',
  healthStartPeriod: '--health-start-period',
  noHealthcheck: '--no-healthcheck'
} as const

/* ---------------- all-blank rows ---------------- */

export const portIsEmpty = (row: PortRow): boolean =>
  row.hostIp.trim().length === 0 && row.hostPort.trim().length === 0 && row.containerPort.trim().length === 0

export const volumeIsEmpty = (row: VolumeRow): boolean =>
  row.source.trim().length === 0 && row.target.trim().length === 0

export const envIsEmpty = (row: EnvRow): boolean => row.key.trim().length === 0 && row.value.length === 0

export const labelIsEmpty = (row: LabelRow): boolean => row.key.trim().length === 0 && row.value.length === 0

export const pathIsEmpty = (row: PathRow): boolean => row.path.trim().length === 0

/* ---------------- assembly ---------------- */

function addValue(args: string[], flag: string, value: string): void {
  const trimmed = value.trim()
  if (trimmed.length > 0) {
    args.push(flag)
    args.push(trimmed)
  }
}

function buildPortSpec(port: PortRow): string {
  const ip = port.hostIp.trim()
  const host = port.hostPort.trim()
  const container = port.containerPort.trim()
  const protocol = port.protocol.trim().toLowerCase()
  let text = ''
  if (ip.length > 0) text += `${ip}:`
  if (host.length > 0 || ip.length > 0) text += `${host}:`
  text += container
  if (protocol.length > 0 && protocol !== 'tcp') text += `/${protocol}`
  return text
}

const buildVolumeSpec = (volume: VolumeRow): string =>
  `${volume.source.trim()}:${volume.target.trim()}${volume.readOnly ? RUN_FLAGS.readOnly : ''}`

/**
 * Produce the argument array handed to `wslc` (first element is the verb run).
 * Fixed order: flags → value options → env/labels → ports → entrypoint → tmpfs/volumes → health
 * check → extra arguments → image → command → arguments.
 */
export function runArgs(spec: RunSpec): string[] {
  const args: string[] = ['run']

  if (spec.detach) args.push(RUN_FLAGS.detach)
  if (spec.interactive) args.push(RUN_FLAGS.interactive)
  if (spec.tty) args.push(RUN_FLAGS.tty)
  if (spec.rm) args.push(RUN_FLAGS.rm)
  if (spec.publishAll) args.push(RUN_FLAGS.publishAll)

  addValue(args, RUN_FLAGS.pullPolicy, spec.pullPolicy)
  addValue(args, RUN_FLAGS.name, spec.name)
  addValue(args, RUN_FLAGS.hostname, spec.hostname)
  addValue(args, RUN_FLAGS.network, spec.network)
  addValue(args, RUN_FLAGS.cpus, spec.cpus)
  addValue(args, RUN_FLAGS.memory, spec.memory)
  addValue(args, RUN_FLAGS.shmSize, spec.shmSize)
  addValue(args, RUN_FLAGS.workdir, spec.workdir)
  addValue(args, RUN_FLAGS.user, spec.user)

  for (const env of spec.envVars) {
    if (envIsEmpty(env)) continue
    const key = env.key.trim()
    args.push(RUN_FLAGS.env, env.value.length === 0 ? `${key}=` : `${key}=${env.value}`)
  }
  addValue(args, RUN_FLAGS.envFile, spec.envFile)

  for (const label of spec.labels) {
    if (labelIsEmpty(label)) continue
    args.push(RUN_FLAGS.label, `${label.key.trim()}=${label.value}`)
  }

  for (const port of spec.ports) {
    if (portIsEmpty(port)) continue
    args.push(RUN_FLAGS.port, buildPortSpec(port))
  }

  addValue(args, RUN_FLAGS.entrypoint, spec.entrypoint)

  for (const tmpfs of spec.tmpfsPaths) {
    if (pathIsEmpty(tmpfs)) continue
    args.push(RUN_FLAGS.tmpfs, tmpfs.path.trim())
  }

  for (const volume of spec.volumes) {
    if (volumeIsEmpty(volume)) continue
    args.push(RUN_FLAGS.volume, buildVolumeSpec(volume))
  }

  addValue(args, RUN_FLAGS.healthCmd, spec.healthCmd)
  addValue(args, RUN_FLAGS.healthInterval, spec.healthInterval)
  addValue(args, RUN_FLAGS.healthTimeout, spec.healthTimeout)
  addValue(args, RUN_FLAGS.healthRetries, spec.healthRetries)
  addValue(args, RUN_FLAGS.healthStartPeriod, spec.healthStartPeriod)
  if (spec.noHealthcheck) args.push(RUN_FLAGS.noHealthcheck)

  for (const extra of tokenize(spec.extraArgs)) args.push(extra)

  const image = spec.image.trim()
  if (image.length > 0) args.push(image)

  const command = spec.command.trim()
  if (command.length > 0) args.push(command)

  for (const argument of tokenize(spec.arguments)) args.push(argument)
  return args
}

/** Assemble the one command line meant for humans to copy (quoting rules keep it standing in both PowerShell and cmd) */
export const runCommand = (spec: RunSpec): string =>
  `wslc ${runArgs(spec).map(quote).join(' ')}`

/* ---------------- validation ---------------- */

export type RunIssueCode =
  | 'image-missing'
  | 'port-container'
  | 'port-number'
  | 'port-range'
  | 'port-protocol'
  | 'volume-source'
  | 'volume-target'
  | 'tmpfs-path'
  | 'env-key'
  | 'label-key'
  | 'health-retries'
  | 'cpus'

/** Code picks which sentence to show, Row is the 1-based row number, Value echoes the raw input */
export interface RunIssue {
  code: RunIssueCode
  row?: number
  value?: string
}

/** A port may be a single one (1..65535) or a range (start-end, start<=end); the span is returned for pairing checks */
function portOrRange(text: string): { low: number; high: number } | null {
  if (!text.includes('-')) {
    if (!/^\d+$/.test(text)) return null
    const single = Number.parseInt(text, 10)
    if (single < 1 || single > 65535) return null
    return { low: single, high: single }
  }
  const parts = text.split('-').map((part) => part.trim())
  if (parts.length !== 2) return null
  if (!parts[0] || !parts[1] || !/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) return null
  const low = Number.parseInt(parts[0], 10)
  const high = Number.parseInt(parts[1], 10)
  if (low < 1 || high > 65535 || low > high) return null
  return { low, high }
}

const startsContainerPath = (value: string): boolean => {
  const text = value.trim()
  return text.length > 0 && (text[0] === '/' || text[0] === '~')
}

/** Collect every problem (not just the first); the UI lists them row by row; an empty list = safe to run */
export function validateRunSpec(spec: RunSpec): RunIssue[] {
  const issues: RunIssue[] = []

  if (spec.image.trim().length === 0) issues.push({ code: 'image-missing' })

  spec.ports.forEach((port, index) => {
    if (portIsEmpty(port)) return
    const row = index + 1
    const container = port.containerPort.trim()
    let containerRange: { low: number; high: number } | null = null
    if (container.length === 0) {
      issues.push({ code: 'port-container', row })
    } else {
      containerRange = portOrRange(container)
      if (!containerRange) issues.push({ code: 'port-number', row, value: container })
    }

    const host = port.hostPort.trim()
    if (host.length > 0) {
      const hostRange = portOrRange(host)
      if (!hostRange) {
        issues.push({ code: 'port-number', row, value: host })
      } else if (containerRange && hostRange.high - hostRange.low !== containerRange.high - containerRange.low) {
        // One side a range, the other a single port (or two ranges of different length) — wslc refuses outright
        issues.push({ code: 'port-range', row })
      }
    }

    const protocol = port.protocol.trim()
    if (protocol.length > 0 && protocol.toLowerCase() !== 'tcp' && protocol.toLowerCase() !== 'udp') {
      issues.push({ code: 'port-protocol', row })
    }
  })

  spec.volumes.forEach((volume, index) => {
    if (volumeIsEmpty(volume)) return
    const row = index + 1
    if (volume.source.trim().length === 0) issues.push({ code: 'volume-source', row })
    if (!startsContainerPath(volume.target)) issues.push({ code: 'volume-target', row })
  })

  spec.tmpfsPaths.forEach((tmpfs, index) => {
    if (pathIsEmpty(tmpfs)) return
    if (!startsContainerPath(tmpfs.path)) issues.push({ code: 'tmpfs-path', row: index + 1 })
  })

  spec.envVars.forEach((env, index) => {
    if (envIsEmpty(env)) return
    const key = env.key.trim()
    if (key.length === 0 || key.includes('=')) issues.push({ code: 'env-key', row: index + 1 })
  })

  spec.labels.forEach((label, index) => {
    if (labelIsEmpty(label)) return
    const key = label.key.trim()
    if (key.length === 0 || key.includes('=')) issues.push({ code: 'label-key', row: index + 1 })
  })

  if (spec.healthRetries.trim().length > 0 && !/^\d+$/.test(spec.healthRetries.trim())) {
    issues.push({ code: 'health-retries' })
  }

  if (spec.cpus.trim().length > 0) {
    const value = Number(spec.cpus.trim())
    if (!/^[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?$/.test(spec.cpus.trim()) || !Number.isFinite(value) || value <= 0) {
      issues.push({ code: 'cpus' })
    }
  }

  return issues
}

/** Issue code → the one human sentence on the UI (with row number and echoed raw value) */
export function describeRunIssue(issue: RunIssue): string {
  const row = String(issue.row ?? 0)
  switch (issue.code) {
    case 'image-missing':
      return 'Image must not be empty — at least one image is required.'
    case 'port-container':
      return `Port row ${row}: container port must not be empty.`
    case 'port-number':
      return `Port row ${row}: ${issue.value ?? ''} does not look like a port (use 8080 or 8000-8010).`
    case 'port-range':
      return `Port row ${row}: both sides must be single ports, or ranges of equal length.`
    case 'port-protocol':
      return `Port row ${row}: protocol can only be tcp or udp.`
    case 'volume-source':
      return `Mount row ${row}: missing source (host path or volume name).`
    case 'volume-target':
      return `Mount row ${row}: container path must start with /.`
    case 'tmpfs-path':
      return `tmpfs row ${row}: path must start with /.`
    case 'env-key':
      return `Environment row ${row}: variable name must not be empty or contain =.`
    case 'label-key':
      return `Label row ${row}: key must not be empty or contain =.`
    case 'health-retries':
      return 'Health check retries must be an integer.'
    case 'cpus':
      return 'CPU count must be a number, e.g. 0.5, 1, 2.5.'
  }
}

/* ---------------- read-back (parsing an existing command) ---------------- */

/**
 * The complete set of value-taking options of `wslc run` (copied in full against `wslc run --help`,
 * long and short forms alike). Unknown options pass the flag itself through and never swallow the
 * following image name; pairs with no matching form control go whole into "Extra arguments".
 */
const VALUE_FLAGS = new Set([
  '--cidfile', '--cpus', '--dns', '--dns-option', '--dns-search', '--domainname',
  '--entrypoint', '-e', '--env', '--env-file', '--gpus',
  '--health-cmd', '--health-interval', '--health-retries', '--health-start-period', '--health-timeout',
  '-h', '--hostname', '--ip', '-l', '--label', '-m', '--memory',
  '--mount', '--name', '--network', '--network-alias',
  '-p', '--publish', '--pull', '--shm-size', '--stop-signal', '--stop-timeout',
  '--tmpfs', '--ulimit', '-u', '--user', '-v', '--volume', '-w', '--workdir'
])

/** Read one `wslc run ...` line back (accepts wslc / wslc.exe / absolute path / `wslc container run` prefixes); null when unintelligible */
export function tryParseRun(commandLine: string): RunSpec | null {
  if (commandLine.trim().length === 0) return null

  const tokens = tokenize(commandLine)
  let start = 0

  if (tokens.length > 0 && isWslcToken(tokens[0]!)) start = 1
  if (start >= tokens.length) return null

  if (
    tokens[start]?.toLowerCase() === 'container' &&
    tokens[start + 1]?.toLowerCase() === 'run'
  ) {
    start += 2
  } else if (tokens[start]?.toLowerCase() === 'run') {
    start += 1
  } else {
    return null
  }

  const result = emptyRunSpec()
  result.detach = false
  const positionals: string[] = []

  for (let i = start; i < tokens.length; i++) {
    const token = tokens[i]!

    // Once positionals start, everything after them is positional (image / command / container
    // arguments): the general docker-style CLI convention — options must precede the image.
    if (positionals.length > 0 || !token.startsWith('-') || token === '-') {
      positionals.push(token)
      continue
    }

    const takeValue = (): string | null => (i + 1 < tokens.length ? tokens[++i]! : null)

    switch (token) {
      case '-d':
      case '--detach':
        result.detach = true
        break
      case '-i':
      case '--interactive':
        result.interactive = true
        break
      case '-t':
      case '--tty':
        result.tty = true
        break
      case '--rm':
        result.rm = true
        break
      case '-P':
      case '--publish-all':
        result.publishAll = true
        break
      case '--no-healthcheck':
        result.noHealthcheck = true
        break

      case '--pull': {
        // The three known policies land back in the dropdown; unknown ones (--pull if-not-present)
        // pass the whole pair into "Extra arguments" — otherwise the dropdown would show "Default"
        // while the command runs something else, and preview and execution would disagree.
        const pull = takeValue()
        if (pull === null) break
        if ((PULL_POLICIES as readonly string[]).includes(pull)) result.pullPolicy = pull
        else result.extraArgs = joinQuoted(result.extraArgs, token, pull)
        break
      }
      case '--name':
        result.name = takeValue() ?? ''; break
      case '-h':
      case '--hostname':
        result.hostname = takeValue() ?? ''; break
      case '--network':
        result.network = takeValue() ?? ''; break
      case '--cpus':
        result.cpus = takeValue() ?? ''; break
      case '-m':
      case '--memory':
        result.memory = takeValue() ?? ''; break
      case '--shm-size':
        result.shmSize = takeValue() ?? ''; break
      case '-w':
      case '--workdir':
        result.workdir = takeValue() ?? ''; break
      case '-u':
      case '--user':
        result.user = takeValue() ?? ''; break
      case '--env-file':
        result.envFile = takeValue() ?? ''; break
      case '--entrypoint':
        result.entrypoint = takeValue() ?? ''; break
      case '--health-cmd':
        result.healthCmd = takeValue() ?? ''; break
      case '--health-interval':
        result.healthInterval = takeValue() ?? ''; break
      case '--health-timeout':
        result.healthTimeout = takeValue() ?? ''; break
      case '--health-retries':
        result.healthRetries = takeValue() ?? ''; break
      case '--health-start-period':
        result.healthStartPeriod = takeValue() ?? ''; break

      case '-e':
      case '--env': {
        const env = takeValue()
        if (env !== null) {
          const eq = env.indexOf('=')
          result.envVars.push(
            eq < 0 ? { key: env, value: '' } : { key: env.slice(0, eq), value: env.slice(eq + 1) }
          )
        }
        break
      }
      case '-l':
      case '--label': {
        const label = takeValue()
        if (label !== null) {
          const eq = label.indexOf('=')
          result.labels.push(
            eq < 0 ? { key: label, value: '' } : { key: label.slice(0, eq), value: label.slice(eq + 1) }
          )
        }
        break
      }
      case '-p':
      case '--publish': {
        const port = takeValue()
        if (port !== null) result.ports.push(parsePortSpec(port))
        break
      }
      case '-v':
      case '--volume': {
        const volume = takeValue()
        if (volume !== null) result.volumes.push(parseVolumeSpec(volume))
        break
      }
      case '--tmpfs': {
        const path = takeValue()
        if (path !== null) result.tmpfsPaths.push({ path })
        break
      }

      default:
        if (VALUE_FLAGS.has(token) && i + 1 < tokens.length) {
          // Known value flag with no matching form control (--gpus/--dns/--ulimit…): pass the whole pair into "Extra arguments"
          result.extraArgs = joinQuoted(result.extraArgs, token, tokens[++i]!)
        } else {
          result.extraArgs = joinQuoted(result.extraArgs, token)
        }
        break
    }
  }

  if (positionals.length > 0) result.image = positionals[0]!
  if (positionals.length > 1) result.command = positionals[1]!
  if (positionals.length > 2) result.arguments = positionals.slice(2).map(quote).join(' ')

  return result
}

function isWslcToken(token: string): boolean {
  let name = token.replace(/^["']|["']$/g, '').replace(/\\/g, '/')
  const slash = name.lastIndexOf('/')
  if (slash >= 0) name = name.slice(slash + 1)
  if (name.toLowerCase().endsWith('.exe')) name = name.slice(0, -4)
  return name.toLowerCase() === 'wslc'
}

function joinQuoted(current: string, ...parts: string[]): string {
  const joined = parts.map(quote).join(' ')
  return current.trim().length === 0 ? joined : `${current.trimEnd()} ${joined}`
}

/** Only tcp/udp are recognized: exotic protocols (sctp etc.) are what wslc itself rejects anyway — normalizing to tcp keeps form, command, and validation saying the same thing */
function parsePortSpec(text: string): PortRow {
  const row: PortRow = { hostIp: '', hostPort: '', containerPort: '', protocol: 'tcp' }
  let body = text
  const slash = body.lastIndexOf('/')
  if (slash >= 0) {
    row.protocol = body.slice(slash + 1).toLowerCase() === 'udp' ? 'udp' : 'tcp'
    body = body.slice(0, slash)
  }
  const parts = body.split(':')
  if (parts.length === 1) {
    row.containerPort = parts[0]!
  } else if (parts.length === 2) {
    row.hostPort = parts[0]!
    row.containerPort = parts[1]!
  } else {
    row.hostIp = parts[0]!
    row.hostPort = parts[1]!
    row.containerPort = parts.slice(2).join(':')
  }
  return row
}

/** The colon in a drive letter (`C:\data`) is not a separator: a colon at index 1 followed by a backslash belongs to the drive */
function parseVolumeSpec(text: string): VolumeRow {
  const parts: string[] = []
  let current = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    const isDriveColon = i === 1 && /[A-Za-z]/.test(text[0]!) && text.length > 2 && text[2] === '\\'
    if (c === ':' && !isDriveColon) {
      parts.push(current)
      current = ''
    } else {
      current += c
    }
  }
  parts.push(current)
  return {
    source: parts[0] ?? '',
    target: parts[1] ?? '',
    readOnly: (parts[2] ?? '').toLowerCase() === 'ro'
  }
}

/* ---------------- tokenizing and quoting ---------------- */

/**
 * Quote-aware command-line tokenizer: backslashes inside double quotes follow CommandLineToArgvW
 * semantics (2n backslashes + quote → n backslashes, quote delimits; 2n+1 → n backslashes + one
 * literal quote); single-quoted spans stay verbatim (we never generate them — they exist so
 * hand-written PowerShell commands read back without blowing up).
 */
export function tokenize(text: string): string[] {
  const tokens: string[] = []
  if (text.length === 0) return tokens

  let current = ''
  let hasToken = false
  let inQuotes = false
  let i = 0

  const flush = (): void => {
    if (hasToken) {
      tokens.push(current)
      current = ''
      hasToken = false
    }
  }

  while (i < text.length) {
    const c = text[i]!

    if (!inQuotes && (c === ' ' || c === '\t' || c === '\r' || c === '\n')) {
      flush()
      i += 1
      continue
    }

    if (c === '\\') {
      let backslashes = 0
      let j = i
      while (j < text.length && text[j] === '\\') {
        backslashes += 1
        j += 1
      }
      hasToken = true
      if (j < text.length && text[j] === '"') {
        current += '\\'.repeat(Math.floor(backslashes / 2))
        if (backslashes % 2 === 1) current += '"'
        else inQuotes = !inQuotes
        i = j + 1
        continue
      }
      current += '\\'.repeat(backslashes)
      i = j
      continue
    }

    if (c === '"') {
      hasToken = true
      inQuotes = !inQuotes
      i += 1
      continue
    }

    if (c === "'" && !inQuotes) {
      hasToken = true
      i += 1
      while (i < text.length && text[i] !== "'") {
        current += text[i]!
        i += 1
      }
      i += 1
      continue
    }

    hasToken = true
    current += c
    i += 1
  }

  flush()
  return tokens
}

function needsQuotes(token: string): boolean {
  for (const c of token) {
    if (' \t"\';&|<>()^$`'.includes(c)) return true
  }
  return false
}

/** Double quotes only when needed, escaped by CommandLineToArgvW rules (backslashes before " and at the end are doubled) */
export function quote(token: string): string {
  if (token.length > 0 && !needsQuotes(token)) return token

  let out = '"'
  let backslashes = 0
  for (const c of token) {
    if (c === '\\') {
      backslashes += 1
      out += c
      continue
    }
    if (c === '"') {
      out += '\\'.repeat(backslashes)
      backslashes = 0
      out += '\\"'
      continue
    }
    backslashes = 0
    out += c
  }
  out += '\\'.repeat(backslashes)
  out += '"'
  return out
}

/* ---------------- run history ---------------- */

/** Lives one session, never hits disk: it saves the "this one did not work, let me keep editing" working scene, not an archive */
export const HISTORY_CAPACITY = 100

export interface RunHistoryEntry {
  command: string
  /** Local time shown in the list; second precision is enough to tell order apart */
  timeText: string
}

export const historyTimeText = (at: number): string => {
  const d = new Date(at)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/**
 * Record one executed command and return the new list: newest first; if it equals the newest entry
 * the old list comes back unchanged (double-clicking Run must not grow two identical lines); past
 * 100 entries the oldest falls off.
 */
export function recordRunHistory(
  entries: readonly RunHistoryEntry[],
  command: string,
  at: number
): RunHistoryEntry[] {
  if (command.trim().length === 0) return [...entries]
  if (entries.length > 0 && entries[0]!.command === command) return [...entries]
  const next = [{ command, timeText: historyTimeText(at) }, ...entries]
  return next.slice(0, HISTORY_CAPACITY)
}
