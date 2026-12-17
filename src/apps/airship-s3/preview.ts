import { decodeText } from '@airship/textdecode'

/**
 * What the preview pane can show.
 *
 * Only two criteria: **the type is recognized** and **it is not too big**. Anything
 * unrecognized gets no preview — a desktop client shoving unknown bytes into an
 * `<img>` or `<pre>` misleads people more than drawing nothing at all.
 *
 * The 8 MiB ceiling is this layer's design decision: the preview exists to "check
 * this is the right file at a glance". To read the content, download it; to show
 * someone else, copy the link — there is no reason to pull eight-plus megabytes
 * into memory for one glance.
 */
export const PREVIEW_MAX = 8 * 1024 * 1024

export type Preview =
  | { kind: 'image'; url: string }
  | { kind: 'text'; text: string }
  | { kind: 'none'; reason: string }

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/avif']
const TEXT_TYPES = ['text/', 'application/json', 'application/xml', 'application/x-yaml', 'image/svg+xml']

function nameOf(key: string): string {
  const slash = key.lastIndexOf('/')
  return slash < 0 ? key : key.slice(slash + 1)
}

function extOf(key: string): string {
  const dot = nameOf(key).lastIndexOf('.')
  return dot < 0 ? '' : key.slice(dot + 1).toLowerCase()
}

const TEXT_EXTS = ['txt', 'md', 'json', 'csv', 'log', 'yml', 'yaml', 'ini', 'conf', 'ts', 'tsx', 'js', 'css', 'html', 'sh', 'py']

/** The sentence shown past the ceiling: the size quoted is the endpoint's number, not bytes read back */
export function tooBigReason(bytes: number): string {
  return `It is ${Math.round(bytes / 1024 / 1024)} MB, over the 8 MB preview limit`
}

/**
 * Produce a preview. `contentType` is what the endpoint stored — it may be empty or
 * wrong (objects uploaded without a type), so when the type is unrecognized the
 * extension gets a second look. This is not guessing: it is the standard practice of
 * this kind of client.
 */
export function makePreview(key: string, contentType: string, bytes: Uint8Array): Preview {
  if (bytes.byteLength > PREVIEW_MAX) return { kind: 'none', reason: tooBigReason(bytes.byteLength) }
  const type = contentType.toLowerCase()
  const ext = extOf(key)

  if (IMAGE_TYPES.some((t) => type.startsWith(t)) || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif'].includes(ext)) {
    // blob: is already allowed by img-src in the CSP; this opens no new hole
    const mime = type.includes('image/') ? type.split(';')[0] : `image/${ext === 'jpg' ? 'jpeg' : ext}`
    const blob = new Blob([bytes.slice()], { type: mime })
    return { kind: 'image', url: URL.createObjectURL(blob) }
  }

  // With no type from the endpoint we do not assume "then it must be text":
  // only an extension in this small table is read as text
  const looksText = TEXT_TYPES.some((t) => type.startsWith(t)) || TEXT_EXTS.includes(ext)

  if (looksText) {
    return { kind: 'text', text: decodeText(bytes) }
  }

  return { kind: 'none', reason: `No preview for this type (${type === '' ? ext || 'unknown' : type})` }
}
