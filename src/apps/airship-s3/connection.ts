import type { AppApi } from '@airship/contract'

/**
 * Every object-storage endpoint this machine connects to, and its on-disk shape.
 *
 * One **source** = one endpoint plus its keys, with a display name chosen in the UI
 * (「Home RustFS」 and the like): one person routinely stays connected to several
 * providers — the old shape stored a single connection and had no room for a second.
 * Switched to a list on 2026-11-08; the old entry is **not migrated**: the legacy
 * `connection` key in settings is read and ignored, so the first launch of this
 * version asks you to fill the form once more (a compatibility shim for a text box
 * that changed shape was not worth it).
 *
 * Only `name`, `endpoint` and the two keys are "typed by the user"; `region` exists
 * for signing: SigV4 requires a region string. Self-hosted endpoints (RustFS, MinIO)
 * never validate it, while real AWS and Aliyun OSS demand one — hence it is a field in the UI.
 *
 * Buckets always use **path style** (`http://host/bucket/key`): nearly every
 * self-hosted endpoint works that way and real AWS accepts it too. Virtual-host
 * style (`bucket.host/key`) needs DNS and certificates arranged on the endpoint's
 * side — a desktop client cannot guess that into place.
 */
export interface Source {
  /** The name the UI reads out; unique within one list */
  name: string
  /** Shaped like http://localhost:9000 or https://s3.us-west-2.amazonaws.com, no trailing slash */
  endpoint: string
  region: string
  accessKeyId: string
  secretAccessKey: string
}

/** The two settings keys: one for the whole source list, one for which is current */
export const SOURCES_KEY = 'sources'
export const CURRENT_KEY = 'currentSource'

/** The endpoint and region pre-filled on first launch (when the list is empty) */
export const DEFAULT_ENDPOINT = 'http://localhost:9000'
export const DEFAULT_REGION = 'us-east-1'

/** The five fields in the UI */
export interface SourceInput {
  name: string
  endpoint: string
  region: string
  accessKeyId: string
  secretAccessKey: string
}

/**
 * Turn the five UI fields into a Source; when that fails, hand back one readable reason.
 *
 * The wording is part of the contract (scenario OS-002 in the book pins these very
 * sentences), so it lives here, not in a component. Deliberately nothing beyond
 * "add an http:// for you" or "strip the trailing slash" is done: a mistyped
 * address must be visible on the spot — silently rewriting it means that when the
 * endpoint changes later, nobody can tell which one was actually connected.
 *
 * `taken` is the list of names **other than its own** already present: a name has
 * to identify whose endpoint it is, and a duplicate makes "which provider" ambiguous.
 */
export function parseSource(input: SourceInput, taken: string[] = []): { ok: true; source: Source } | { ok: false; reason: string } {
  const name = input.name.trim()
  if (name === '') return { ok: false, reason: 'The name is empty (give this source a name you can recognize)' }
  if (taken.includes(name)) return { ok: false, reason: `There is already a source named "${name}", pick another name` }

  const raw = input.endpoint.trim()
  if (raw === '') return { ok: false, reason: 'The endpoint is empty' }
  // Check the scheme first: `new URL('localhost:9000')` parses localhost as the protocol name,
  // which would make the "must be http or https" sentence nonsense — a missing scheme is the
  // single most common way to mistype an address, so it gets called out on the spot
  if (!/^https?:\/\//i.test(raw)) return { ok: false, reason: `The endpoint must start with http:// or https://, got ${raw}` }

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, reason: `The endpoint must be a full URL, got ${raw}` }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: `The endpoint can only be http or https, got ${url.protocol.replace(':', '')}` }
  }
  if (url.hostname === '') return { ok: false, reason: `The endpoint has no hostname, got ${raw}` }
  if (url.pathname.replace(/\/+$/, '') !== '') {
    return { ok: false, reason: `The endpoint should stop at host and port, got ${raw}` }
  }

  const accessKeyId = input.accessKeyId.trim()
  const secretAccessKey = input.secretAccessKey.trim()
  if (accessKeyId === '') return { ok: false, reason: 'The Access Key is empty' }
  if (secretAccessKey === '') return { ok: false, reason: 'The Secret Key is empty' }

  const region = input.region.trim()
  if (region === '') return { ok: false, reason: 'The region is empty (for a self-hosted endpoint, us-east-1 works if you do not know what to type)' }

  // Strip the trailing slash: one extra slash makes the SDK build //bucket/key, and both the signature and routing break
  const endpoint = `${url.protocol}//${url.host}`
  return { ok: true, source: { name, endpoint, region, accessKeyId, secretAccessKey } }
}

/** A list entry shaped wrong (old data, a hand-edited file) counts as absent — no guessing */
function asSource(value: unknown): Source | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<SourceInput>
  const parsed = parseSource(
    {
      name: String(raw.name ?? ''),
      endpoint: String(raw.endpoint ?? ''),
      region: String(raw.region ?? ''),
      accessKeyId: String(raw.accessKeyId ?? ''),
      secretAccessKey: String(raw.secretAccessKey ?? '')
    },
    // Reading from disk does not compare names: if the list really holds two entries
    // with the same name, the UI still shows both — it must not drop the second one
    // just because "the name collides"
    []
  )
  return parsed.ok ? parsed.source : null
}

/** Load the list from settings; never stored means an empty list (the UI then lays out the connection card) */
export async function loadSources(api: AppApi): Promise<Source[]> {
  const stored = await api.settings.get<unknown[]>(SOURCES_KEY, [])
  if (!Array.isArray(stored)) return []
  return stored.map(asSource).filter((s): s is Source => s !== null)
}

/** The name of the current source; if the list has no such entry, treat it as unchosen */
export async function loadCurrent(api: AppApi): Promise<string> {
  return await api.settings.get<string>(CURRENT_KEY, '')
}

export async function saveSources(api: AppApi, sources: Source[]): Promise<void> {
  await api.settings.set(SOURCES_KEY, sources satisfies Source[])
}

export async function saveCurrent(api: AppApi, name: string): Promise<void> {
  await api.settings.set(CURRENT_KEY, name)
}
