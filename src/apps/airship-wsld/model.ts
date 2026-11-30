import { parseLabels, type RawContainer, type RawImage } from './parse'

/**
 * State mapping and display copy.
 *
 * This layer does one thing: turn the fields wslc reports back into human-readable words.
 * Every rule comes from observation — e.g. the casing of `State` is not guaranteed, and
 * `<none>` is not a repository name but "no tag".
 */

export const DASH = '—'

export const dash = (value: string | null | undefined): string => {
  const text = (value ?? '').trim()
  return text.length === 0 ? DASH : text
}

/* ---------------- containers ---------------- */

/** `State` counts as running only when it is running (case-insensitive) */
export const isRunning = (state: string): boolean => state.trim().toLowerCase() === 'running'

/** `Names` may be a comma-separated alias list: take the first, and strip the docker-style leading `/` */
export function containerName(names: string): string {
  const first = names
    .split(',')
    .map((part) => part.trim())
    .find((part) => part.length > 0)
  return (first ?? '').replace(/^\/+/, '')
}

export const containerLabel = (container: RawContainer): string =>
  containerName(container.names) || container.id

export const stateLabel = (container: RawContainer): string =>
  isRunning(container.state) ? 'Running' : 'Stopped'

/** The three tones of the leading status dot; the judgment uses only the state and health-check fields */
export type ContainerTone = 'running' | 'error' | 'stopped'

/** Explicitly reported bad states; any unrecognized state counts as "not running" — never guessed as an error */
const ERROR_STATES = ['error', 'dead']

export function containerTone(container: RawContainer): ContainerTone {
  const state = container.state.trim().toLowerCase()
  if (state === 'running') return 'running'
  if (ERROR_STATES.includes(state) || container.health.trim().toLowerCase() === 'unhealthy') return 'error'
  return 'stopped'
}

/** The container-metadata label records the port mapping from creation time; once the container stops, `Ports` goes empty and only this remains */
const METADATA_LABEL = 'com.microsoft.wsl.container.metadata'

/** In a form like `127.0.0.1:9000->9000/tcp`, the number between the colon and the arrow is the local one */
const HOST_PORT_RE = /(?::|^)\s*(\d{1,5})\s*->/

function toPort(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 65_536 ? n : null
}

function portsFromText(text: string): number[] {
  const out: number[] = []
  for (const part of text.split(',')) {
    const hit = HOST_PORT_RE.exec(part.trim())
    if (!hit) continue
    const port = toPort(hit[1])
    if (port !== null) out.push(port)
  }
  return out
}

function portsFromMetadata(labels: string): number[] {
  for (const entry of parseLabels(labels)) {
    if (entry.key !== METADATA_LABEL) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(entry.value)
    } catch {
      return []
    }
    const list = (parsed as { V1?: { Ports?: unknown } } | null)?.V1?.Ports
    if (!Array.isArray(list)) return []
    return list
      .map((item) => toPort((item as { HostPort?: unknown } | null)?.HostPort))
      .filter((port): port is number => port !== null)
  }
  return []
}

/**
 * Port numbers mapped onto this machine, ascending and de-duplicated.
 *
 * Observed (wslc 3.0.1): a running container writes `Ports` as
 * `127.0.0.1:9000->9000/tcp, 127.0.0.1:9001->9001/tcp`; once stopped, `Ports` is an empty string
 * and the mapping survives only in the metadata label's `V1.Ports[].HostPort` — read both. What the
 * row must report is "which local port can reach this container", regardless of whether it runs now.
 */
export function hostPorts(container: RawContainer): number[] {
  const ports = new Set(hostPortsIn(container))
  return [...ports].sort((a, b) => a - b)
}

function hostPortsIn(container: RawContainer): number[] {
  const live = portsFromText(container.ports)
  return live.length > 0 ? live : portsFromMetadata(container.labels)
}

/** When there is no mapping at all, show a dash — an empty cell makes people suspect a rendering bug */
export const hostPortsText = (container: RawContainer): string => {
  const ports = hostPorts(container)
  return ports.length === 0 ? DASH : ports.join(', ')
}

/** Running ones first, then by name within each tier (case-insensitive) */
export function sortContainers(list: readonly RawContainer[]): RawContainer[] {
  return [...list].sort((a, b) => {
    const rank = Number(isRunning(a.state)) - Number(isRunning(b.state))
    if (rank !== 0) return -rank
    return containerLabel(a).localeCompare(containerLabel(b), 'zh', { sensitivity: 'base' })
  })
}

/** Search only picks among data already loaded: any substring of name, image, or ID — case-insensitive, no anchor */
export function containerMatches(container: RawContainer, needle: string): boolean {
  const want = needle.trim().toLowerCase()
  if (want.length === 0) return true
  return [containerLabel(container), container.image, container.id].some(
    (field) => field.toLowerCase().includes(want)
  )
}

/** The summary speaks of the whole machine, not just the rows in view */
export const containersSummary = (list: readonly RawContainer[]): string =>
  `${list.length} containers · ${list.filter((c) => isRunning(c.state)).length} running`

export const platformText = (container: RawContainer): string => {
  const parts = [container.platformOs, container.platformArch].map((p) => p.trim()).filter((p) => p.length > 0)
  return parts.length === 0 ? '' : parts.join(' / ')
}

export interface DetailField {
  label: string
  value: string
}

export interface DetailSection {
  title: string
  fields: DetailField[]
}

/** The detail sections: not one field lands in the list; values that are missing are shown as dashes */
export function containerSections(container: RawContainer): DetailSection[] {
  return [
    {
      title: 'Basic info',
      fields: [
        { label: 'ID', value: dash(container.id) },
        { label: 'Image', value: dash(container.image) },
        { label: 'Command', value: dash(container.command) },
        { label: 'Created', value: dash(container.createdAt) },
        { label: 'Platform', value: dash(platformText(container)) },
        { label: 'Size', value: dash(container.size) }
      ]
    },
    {
      title: 'Runtime state',
      fields: [
        { label: 'State', value: dash(container.state) },
        { label: 'Status detail', value: dash(container.status) },
        { label: 'Health check', value: dash(container.health) }
      ]
    },
    {
      title: 'Networking',
      fields: [
        { label: 'Ports', value: dash(container.ports) },
        { label: 'Networks', value: dash(container.networks) }
      ]
    }
  ]
}

/* ---------------- images ---------------- */

/** Empty, `<none>`, `<null>`, `-` — none count as a real value */
function isPlaceholder(value: string): boolean {
  const text = value.trim()
  return text.length === 0 || text === '<none>' || text === '<null>' || text === '-'
}

/** wslc reports the referencing container count as a string; if it cannot be read, say nobody uses it */
export function imageContainerCount(image: RawImage): number {
  const raw = image.containers.trim()
  if (!/^\d+$/.test(raw)) return 0
  return Math.max(0, Number.parseInt(raw, 10))
}

export const imageInUse = (image: RawImage): boolean => imageContainerCount(image) > 0

/** Only a real repository name counts as "tagged" */
export const imageIsTagged = (image: RawImage): boolean => !isPlaceholder(image.repository)

const imageTagText = (image: RawImage): string => (isPlaceholder(image.tag) ? '' : image.tag.trim())

/** The reference used as the main title; an untagged image degrades to its image ID */
export function imageReference(image: RawImage): string {
  if (!imageIsTagged(image)) return image.id
  const tag = imageTagText(image)
  const repo = image.repository.trim()
  return tag.length === 0 ? repo : `${repo}:${tag}`
}

export const imageDisplayName = (image: RawImage): string =>
  imageIsTagged(image) ? imageReference(image) : `Untagged · ${imageShortId(image)}`

export const imageShortId = (image: RawImage): string => image.id.slice(0, 12)

export const imageSizeText = (image: RawImage): string => dash(image.size)

export const imageUsageText = (image: RawImage): string =>
  imageInUse(image) ? `Used by ${imageContainerCount(image)} containers` : 'Not used by any container'

const CREATED_RE =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:\s*(?:GMT|UTC)?([+-]\d{2}):?(\d{2}))?/

const pad = (value: number, width = 2): string => String(value).padStart(width, '0')

/**
 * Creation time: wslc writes `2026-05-13 10:21:49 +0800 GMT+8`. The trailing timezone name confuses
 * generic parsers, so the fields are split apart and computed into local time by hand.
 * If it cannot be recognized, fall back to the relative time; failing that, show the raw text —
 * never a blank cell, never an error.
 */
export function imageCreatedText(image: RawImage): string {
  const raw = image.createdAt.trim()
  const hit = CREATED_RE.exec(raw)
  if (hit) {
    const offsetMinutes = hit[7] ? Number(hit[7]) * 60 + Number(hit[8] ?? '0') : 0
    const stamp =
      Date.UTC(
        Number(hit[1]),
        Number(hit[2]) - 1,
        Number(hit[3]),
        Number(hit[4]),
        Number(hit[5]),
        Number(hit[6])
      ) - offsetMinutes * 60_000
    const at = new Date(stamp)
    return `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`
  }
  const since = image.createdSince.trim()
  return since.length > 0 ? since : dash(raw)
}

export function imageSubtleLine(image: RawImage): string {
  const base = `ID ${imageShortId(image)} · created ${imageCreatedText(image)}`
  return isPlaceholder(image.digest) ? base : `${base} · digest ${image.digest.trim()}`
}

/** In-use images first, then repository name, then tag — all case-insensitive */
export function sortImages(list: readonly RawImage[]): RawImage[] {
  return [...list].sort((a, b) => {
    const rank = Number(imageInUse(a)) - Number(imageInUse(b))
    if (rank !== 0) return -rank
    const repo = a.repository.localeCompare(b.repository, 'zh', { sensitivity: 'base' })
    if (repo !== 0) return repo
    return imageTagText(a).localeCompare(imageTagText(b), 'zh', { sensitivity: 'base' })
  })
}

export function imageMatches(image: RawImage, needle: string): boolean {
  const want = needle.trim().toLowerCase()
  if (want.length === 0) return true
  return [image.repository, image.tag, image.id].some((field) => field.toLowerCase().includes(want))
}

export function imagesSummary(list: readonly RawImage[]): string {
  if (list.length === 0) return 'No images on this machine yet'
  const tagged = list.filter(imageIsTagged).length
  const inUse = list.filter(imageInUse).length
  return `${list.length} images · ${tagged} tagged · ${inUse} used by containers`
}

/* ---------------- moments ---------------- */

export const NEVER_REFRESHED = 'Not refreshed yet'

/** "Last refreshed" is precise to the second */
export function clockOfDay(at: number): string {
  const d = new Date(at)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/**
 * Duration wording on the pull card.
 * On this machine the engine does not stream output mid-run (all three routes — pipe, file,
 * pseudo-TTY — were observed delivering the whole text at exit), so during "in progress" this
 * ticking number is the only thing genuinely moving.
 */
export function elapsedText(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  if (whole < 60) return `${whole}s`
  return `${Math.floor(whole / 60)}m ${pad(whole % 60)}s`
}
