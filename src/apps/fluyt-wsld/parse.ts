/**
 * How wslc output is read.
 *
 * This file only covers "how the outer text becomes data": the four NDJSON layouts, log-line
 * tidying, error-text cleaning, and placeholder values like `<none>`. Field meanings and observed
 * shapes come from the samples left by the original project (wslc 3.0.1); the cases read those
 * samples directly instead of hand-written JSON.
 */

/* ---------------- basic value reading ---------------- */

/**
 * wslc writes numbers as strings (`"Containers":"2"`), but may also write real numbers or booleans.
 * Everything is read back as a string: an unreadable value becomes the empty string and the UI
 * treats it as "no value" — this layer does not throw.
 */
export function loose(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/* ---------------- list parsing ---------------- */

export interface RawContainer {
  id: string
  names: string
  image: string
  command: string
  status: string
  state: string
  runningFor: string
  createdAt: string
  ports: string
  networks: string
  labels: string
  size: string
  health: string
  platformOs: string
  platformArch: string
}

export interface RawImage {
  id: string
  repository: string
  tag: string
  size: string
  createdAt: string
  createdSince: string
  containers: string
  digest: string
}

/** Source snippets stay this long: enough to identify the row, not enough to blow up the error bar */
const SNIPPET_CHARS = 120

function readRecords(text: string, kindLabel: string): Record<string, unknown>[] {
  const whole = text.replace(/^\uFEFF/, '').trim()
  if (whole.length === 0) return []

  const first = whole[0]
  if (first === '[' || first === '{') {
    let parsed: unknown
    try {
      parsed = JSON.parse(whole)
    } catch {
      parsed = undefined // the whole block is not valid JSON, fall back to per-line reading
    }
    if (parsed !== undefined) {
      if (Array.isArray(parsed)) {
        return parsed.map((item, index) => {
          if (!isRecord(item)) throw badLine(index + 1, kindLabel, 'this array item is not an object', String(item), 'item')
          return item
        })
      }
      if (isRecord(parsed)) return [parsed]
      throw badLine(1, kindLabel, 'not an object', whole.slice(0, SNIPPET_CHARS), 'item')
    }
  }

  // NDJSON: one object per line; a bad line reports which line it was
  const lines = whole.split('\n')
  const out: Record<string, unknown>[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim()
    if (line.length === 0) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch (err) {
      throw badLine(i + 1, kindLabel, err instanceof Error ? err.message : String(err), line)
    }
    if (!isRecord(parsed)) throw badLine(i + 1, kindLabel, 'this line is not an object', line)
    out.push(parsed)
  }
  return out
}

function badLine(
  lineNumber: number,
  kindLabel: string,
  reason: string,
  line: string,
  unit: 'line' | 'item' = 'line'
): Error {
  const snippet = line.length > SNIPPET_CHARS ? `${line.slice(0, SNIPPET_CHARS)}…` : line
  return new Error(`wslc output ${unit} ${lineNumber} is not valid ${kindLabel} JSON: ${reason} (source snippet: ${snippet})`)
}

export function parseContainers(text: string): RawContainer[] {
  return readRecords(text, 'container').map((row) => {
    const platform = isRecord(row['Platform']) ? row['Platform'] : {}
    return {
      id: loose(row['ID'] ?? row['Id']),
      names: loose(row['Names']),
      image: loose(row['Image']),
      command: loose(row['Command']),
      status: loose(row['Status']),
      state: loose(row['State']),
      runningFor: loose(row['RunningFor']),
      createdAt: loose(row['CreatedAt']),
      ports: loose(row['Ports']),
      networks: loose(row['Networks']),
      labels: loose(row['Labels']),
      size: loose(row['Size']),
      health: loose(row['HealthStatus']),
      platformOs: loose(platform['os'] ?? platform['OS']),
      platformArch: loose(platform['architecture'] ?? platform['Architecture'])
    }
  })
}

export function parseImages(text: string): RawImage[] {
  return readRecords(text, 'image').map((row) => ({
    id: loose(row['ID'] ?? row['Id']),
    repository: loose(row['Repository']),
    tag: loose(row['Tag']),
    size: loose(row['Size']),
    createdAt: loose(row['CreatedAt']),
    createdSince: loose(row['CreatedSince']),
    containers: loose(row['Containers']),
    digest: loose(row['Digest'])
  }))
}

/* ---------------- container labels ---------------- */

export interface LabelEntry {
  key: string
  value: string
}

/**
 * wslc joins labels into one comma-separated string, and the values themselves may contain commas
 * (that JSON metadata blob does). So cut only at "comma + what looks like a key name + =", skipping
 * the inside of quotes and curly/square brackets. The string itself is ambiguous: better to split
 * off one extra entry than to lose content.
 */
export function parseLabels(raw: string): LabelEntry[] {
  if (raw.trim().length === 0) return []
  const cuts: number[] = []
  let depth = 0
  let inQuotes = false
  let escaped = false

  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!
    if (inQuotes) {
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === '"') inQuotes = false
      continue
    }
    if (c === '"') inQuotes = true
    else if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') depth = Math.max(0, depth - 1)
    else if (c === ',' && depth === 0 && looksLikeNextLabel(raw, i + 1)) cuts.push(i)
  }

  const out: LabelEntry[] = []
  let from = 0
  for (const cut of cuts) {
    pushLabel(out, raw.slice(from, cut))
    from = cut + 1
  }
  pushLabel(out, raw.slice(from))
  return out
}

function looksLikeNextLabel(text: string, at: number): boolean {
  let i = at
  while (i < text.length && text[i] === ' ') i++
  const start = i
  while (i < text.length && isKeyChar(text[i]!)) i++
  return i > start && i < text.length && text[i] === '='
}

/** Label-key charset: alphanumerics plus `.-_/:` (the first two are docker convention, colon and slash come from repository prefixes) */
const KEY_CHARS = '.-_:/'

function isKeyChar(c: string): boolean {
  return /[0-9A-Za-z]/.test(c) || KEY_CHARS.includes(c)
}

function pushLabel(out: LabelEntry[], segment: string): void {
  const text = segment.trim()
  if (text.length === 0) return
  const eq = text.indexOf('=')
  if (eq < 0) out.push({ key: '', value: text })
  else out.push({ key: text.slice(0, eq).trim(), value: text.slice(eq + 1).trim() })
}

/* ---------------- log lines ---------------- */

/** One line displays at most this many characters: an abnormally long log line must not wedge the UI */
export const MAX_LINE_CHARS = 4000

export const TRUNCATED_SUFFIX = '… (this line is too long, display truncated)'

const TIMESTAMP_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s/

/**
 * Raw output → array of lines. Empty text gives an empty list; the trailing empty piece produced by
 * the final newline is not a line, while blank lines in the middle are kept verbatim — they really
 * are part of the log.
 */
export function splitLogLines(raw: string | null | undefined): string[] {
  if (!raw) return []
  const pieces = raw.replace(/\r\n/g, '\n').split('\n')
  const lines = pieces.map((piece) => (piece.endsWith('\r') ? piece.slice(0, -1) : piece))
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** Per-line tidying: the line head is touched only when this request carried -t; unrecognized lines stand as-is */
export function prettyLine(line: string, timestamps: boolean): string {
  const text = timestamps ? replaceTimestampPrefix(line) : line
  return text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS)}${TRUNCATED_SUFFIX}` : text
}

export function prepareLogLines(raw: string, timestamps: boolean): string[] {
  return splitLogLines(raw).map((line) => prettyLine(line, timestamps))
}

function replaceTimestampPrefix(line: string): string {
  const hit = TIMESTAMP_RE.exec(line)
  if (!hit) return line
  const stamp = hit[1]!
  const at = Date.parse(stamp)
  if (Number.isNaN(at)) return line
  return `${clockOf(new Date(at))}${line.slice(stamp.length)}`
}

/** Local hh:mm:ss.mmm */
export function clockOf(date: Date): string {
  const pad = (n: number, w = 2): string => String(n).padStart(w, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

/* ---------------- error wording ---------------- */

/** wslc appends this boilerplate after every error; worthless to the user. It matches the raw
 * Chinese output of wslc itself, so the marker stays Chinese — it is the judgment, not copy. */
const BOILERPLATE = '如果此错误是意外错误'

export const WSLC_FAILED = 'wslc command failed.'

/** stderr → the one sentence on the error bar: drop the boilerplate, drop blank lines, join the rest */
export function cleanWslcError(stderr: string | null | undefined): string {
  if (!stderr || stderr.trim().length === 0) return WSLC_FAILED
  const kept = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.includes(BOILERPLATE))
  return kept.length === 0 ? WSLC_FAILED : kept.join(' ')
}

/** The one sentence when all you hold is an exception */
export function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) return err.message
  return cleanWslcError(String(err ?? ''))
}

/* ---------------- removal conflict and pull result ---------------- */
/**
 * Only the "image in use by containers" class of failure may upgrade the button to force delete;
 * any other failure (image not found, etc.) never surfaces that destructive option.
 */
const CONFLICT_MARKERS = ['must force', 'unable to remove repository reference', 'ERROR_SHARING_VIOLATION']

export function isRemovalConflict(text: string | null | undefined): boolean {
  if (!text) return false
  const lower = text.toLowerCase()
  return CONFLICT_MARKERS.some((marker) => lower.includes(marker.toLowerCase()))
}

/** `wslc pull`'s detailed output ends with a Status: line, which distinguishes "actually downloaded" from "already up to date" */
export function pullIsUpToDate(stdout: string | null | undefined): boolean {
  if (!stdout) return false
  let status = ''
  for (const raw of stdout.split('\n')) {
    const line = raw.trim()
    if (line.toLowerCase().startsWith('status:')) status = line.slice('status:'.length).trim()
  }
  return status.toLowerCase().includes('up to date')
}
