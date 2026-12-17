import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListBucketsCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { Source } from './connection.ts'

/**
 * All the networking work inside the backend process: talking to the object-storage
 * endpoint, and moving local file bytes.
 *
 * This family used to live in the renderer (`client.ts` + `transfer.ts` + that `net`
 * declaration); on 2026-11-24 it moved here wholesale: the window no longer connects
 * to external services directly, the SDK's fetch runs over the backend process's HTTPS
 * module, and neither CSP nor same-origin policy needs relaxing for it — which is why
 * there is not a single `fetch` in this file.
 *
 * The business logic runs entirely over the swappable io: `backend.ts` feeds it the real
 * filesystem, while the test suite runs the same `handle` against an in-memory stand-in
 * volume (the endpoint side still speaks to a real HTTP fake — the criteria are unchanged).
 *
 * Two decisions were tuned against **a real endpoint**, not read off the docs — connect
 * to a RustFS once before changing them:
 *
 *   - `forcePathStyle`: the bucket name is in the path, not the hostname (self-hosted
 *     endpoints almost universally accept only this);
 *   - the two checksum tiers: since SDK 3.750 PutObject carries a CRC32 checksum by
 *     default and validates the response's — most S3-compatible endpoints reject that
 *     with an unreadable XML error. `WHEN_REQUIRED` means "send one only when the
 *     protocol requires it" — i.e. don't.
 *
 * Calls are **stateless**: every one brings its connection (endpoint, keys) in with the
 * payload; the backend stores nothing itself. If the process dies and is respawned there
 * is no "session to restore" — that is what makes dying with the window safe for data.
 */

export interface BucketRow {
  name: string
  /** ISO string; some self-hosted endpoints never return a creation date — with none, the UI says none */
  createdAt: string
}

/** One row in the object list: either a "directory" (common prefix) or an object */
export interface ObjectRow {
  kind: 'prefix' | 'object'
  /** A directory row carries the prefix itself; an object row carries the key */
  key: string
  /** The name the UI reads out: the first segment after the current prefix (directory rows keep the trailing slash) */
  label: string
  size: number
  lastModified: string
}

/** A batch of objects, plus the hint that "there is a next batch" */
export interface ObjectPage {
  rows: ObjectRow[]
  nextToken: string | null
}

export interface ObjectMeta {
  size: number
  contentType: string
  lastModified: string
}

/** How many keys to ask the endpoint per batch: fixed 500, no tiers to choose (criterion OS-059). MaxKeys counts keys, not rows */
export const LIST_PAGE_KEYS = 500

/** Above this size, upload in parts (S3's minimum part is 5 MiB, except the last one) */
export const MULTIPART_FROM = 32 * 1024 * 1024
/** Part size */
export const PART_SIZE = 8 * 1024 * 1024

/* ---------------- Disk work (injectable) ---------------- */

/** The few things the backend needs from disk — one node:fs implementation in `backend.ts`, one in-memory in tests */
export interface BackendIo {
  /** Byte count of this local path; missing, unreadable, or not a file — all return null, no cause distinguished */
  fileSize(path: string): Promise<number | null>
  /** Read a range; throws when unreadable (the caller turns it into the "could not be read" sentence) */
  readRange(path: string, start: number, length: number): Promise<Uint8Array>
  /** Where a download lands: appended while receiving, finish commits and returns the byte count, abort leaves no half file */
  sink(path: string): Sink
}

export interface Sink {
  append(chunk: Uint8Array): Promise<void>
  finish(): Promise<number>
  abort(): Promise<void>
}

/** Events pushed actively to the window (the backend:event family), injected by backend.ts / the tests */
export type Emit = (method: string, payload?: unknown) => void

/* ---------------- Client ---------------- */

/**
 * A small ledger from connection to client.
 *
 * Building a new S3Client per call pays for the TLS handshake every time; the map key
 * is every connection field joined, so changing any one naturally gets a fresh client
 * without anyone notifying anyone.
 */
const clients = new Map<string, S3Client>()

export function clientFor(conn: Source): S3Client {
  const k = `${conn.endpoint}|${conn.region}|${conn.accessKeyId}|${conn.secretAccessKey}`
  const hit = clients.get(k)
  if (hit) return hit
  const created = new S3Client({
    region: conn.region,
    endpoint: conn.endpoint,
    credentials: { accessKeyId: conn.accessKeyId, secretAccessKey: conn.secretAccessKey },
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED'
  })
  clients.set(k, created)
  return created
}

/* ---------------- Short calls ---------------- */

export async function listBuckets(conn: Source): Promise<BucketRow[]> {
  const out = await clientFor(conn).send(new ListBucketsCommand({}))
  return (out.Buckets ?? []).map((b) => ({
    name: b.Name ?? '',
    createdAt: b.CreationDate ? new Date(b.CreationDate).toISOString() : ''
  }))
}

/**
 * List one batch of one level: the delimiter is fixed to `/`, so slashes in keys read
 * as directories in the UI.
 *
 * One call asks for 500 keys and the UI draws exactly the rows the endpoint returns
 * (take them as they come, criteria OS-059~061): `MaxKeys` counts **keys**, not **rows** —
 * when a level is all directories, several keys collapse into one row, so one response
 * can carry far fewer rows than 500 (2026-11-20 RustFS field observation: the 50 tier
 * returned only 25 directory rows). This used to stitch pages until the tier was full
 * (the OS-058 family), retired 2026-11-21: stitching burns over a hundred round trips in
 * front of one big directory, and vendors keep different books on "how many keys a
 * directory costs" (AWS's docs count one rolled-up entry, RustFS counts the underlying
 * keys) — the app cannot out-ledger the endpoint.
 *
 * Forward paging uses the endpoint's native `NextContinuationToken` (forward only, never
 * backward — "previous page" replays the token remembered along the way, see book OS-054).
 */
export async function listObjects(conn: Source, bucket: string, prefix: string, token: string | undefined): Promise<ObjectPage> {
  const out = await clientFor(conn).send(
    new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: prefix === '' ? undefined : prefix,
      Delimiter: '/',
      MaxKeys: LIST_PAGE_KEYS,
      ContinuationToken: token
    })
  )
  const rows: ObjectRow[] = []
  for (const p of out.CommonPrefixes ?? []) {
    const key = p.Prefix ?? ''
    rows.push({ kind: 'prefix', key, label: labelOf(key, prefix), size: 0, lastModified: '' })
  }
  for (const o of out.Contents ?? []) {
    const key = o.Key ?? ''
    // The prefix itself comes back as an object row (the "directory" cell is a stored empty key); listing it would be noise
    if (key === prefix) continue
    rows.push({
      kind: 'object',
      key,
      label: labelOf(key, prefix),
      size: o.Size ?? 0,
      lastModified: o.LastModified ? new Date(o.LastModified).toISOString() : ''
    })
  }
  return { rows, nextToken: out.IsTruncated ? (out.NextContinuationToken ?? null) : null }
}

/** The row name in the list: common prefixes keep their trailing slash — one glance says it is a "directory" */
function labelOf(key: string, prefix: string): string {
  const rest = key.startsWith(prefix) ? key.slice(prefix.length) : key
  if (rest.includes('/')) {
    const head = rest.slice(0, rest.indexOf('/') + 1)
    return head
  }
  return rest
}

export async function headObject(conn: Source, bucket: string, key: string): Promise<ObjectMeta> {
  const out = await clientFor(conn).send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
  return {
    size: out.ContentLength ?? 0,
    contentType: out.ContentType ?? '',
    lastModified: out.LastModified ? new Date(out.LastModified).toISOString() : ''
  }
}

/**
 * Fetch the whole object's bytes — used only by the preview, with the ceiling judged on
 * the UI side (OS-019: past 8 MB, ask only HEAD, never pull the bytes).
 * Downloads do not come through here: that is a receive-while-writing path
 * (downloadJob) with no memory ceiling.
 */
export async function getObjectBytes(conn: Source, bucket: string, key: string): Promise<Uint8Array> {
  const out = await clientFor(conn).send(new GetObjectCommand({ Bucket: bucket, Key: key }))
  if (!out.Body) return new Uint8Array()
  return new Uint8Array(await out.Body.transformToByteArray())
}

/**
 * A directory marker: a zero-byte object whose key ends in `/`.
 *
 * Endpoints have no directories; the `logs/` row is visible only because objects inside
 * it are rolled up by the delimiter. For an empty directory to exist, this one extra key
 * must be stored — every vendor's console stores exactly this when you "create a folder".
 */
export async function putDirMarker(conn: Source, bucket: string, key: string): Promise<void> {
  await clientFor(conn).send(new PutObjectCommand({ Bucket: bucket, Key: key }))
}

/**
 * Whether the endpoint holds this directory marker (a key like `logs/`).
 *
 * Only a 404 counts as "no marker" — that case is a synthetic directory inferred from
 * the objects inside. 403 and connection failures must not be swallowed: swallowing them
 * would read "the key was refused" as "there is no separate marker to delete".
 */
export async function dirMarkerExists(conn: Source, bucket: string, key: string): Promise<boolean> {
  try {
    await clientFor(conn).send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
    return true
  } catch (e) {
    if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return false
    throw e
  }
}

/**
 * Server-side copy of an object to a new key — this is what renaming uses.
 *
 * S3 has no "rename" operation; `CopyObject` + delete-source is the combination every
 * compatible endpoint implements, and AWS's own console's "rename" is exactly this. The
 * ceiling is **5 GB per server-side copy** — bigger objects would need the whole
 * multipart-copy machinery; the UI does not take that job and reads out both numbers on
 * the spot (criterion OS-049).
 */
export async function copyObject(conn: Source, bucket: string, sourceKey: string, destKey: string): Promise<void> {
  await clientFor(conn).send(
    new CopyObjectCommand({
      Bucket: bucket,
      CopySource: encodeCopySource(`${bucket}/${sourceKey}`),
      Key: destKey
    })
  )
}

/** The bucket segment stays verbatim; the key is escaped segment by segment: keys with non-ASCII or spaces must be percent-form in the header */
function encodeCopySource(source: string): string {
  return source.split('/').map(encodeURIComponent).join('/')
}

export async function deleteObject(conn: Source, bucket: string, key: string): Promise<void> {
  await clientFor(conn).send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
}

export async function createBucket(conn: Source, bucket: string): Promise<void> {
  await clientFor(conn).send(new CreateBucketCommand({ Bucket: bucket }))
}

/**
 * A time-limited read link.
 *
 * The validity is "how long someone else can use this link"; the UI offers one default —
 * one hour. The signed URL itself contains no secret: whoever holds it can read the
 * object for that window — which is why it is "temporary", and why the UI should read the
 * duration out loud.
 */
export async function presignGet(conn: Source, bucket: string, key: string, seconds = 3600): Promise<string> {
  return getSignedUrl(clientFor(conn), new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: seconds })
}

/* ---------------- Long tasks: upload and download ---------------- */

export interface UploadPayload {
  conn: Source
  bucket: string
  key: string
  /** Local path: picked-by-button and dropped items take the same shape from here on */
  path: string
  /** The row in the UI recognizes it by this */
  name: string
  contentType: string
  /** Came in by drag-drop: when unreadable, read the sentence specific to it (criterion OS-045) */
  dropped?: boolean
  job: string
}

export interface DownloadPayload {
  conn: Source
  bucket: string
  key: string
  destPath: string
  name: string
  job: string
}

/**
 * Check the disk first, hand off the task second: an unreadable local file throws **on this
 * call** (the UI shows the plain sentence right there) instead of answering "accepted" and
 * adding a failure in a later event. Only after the check: acknowledge, then move bytes async.
 */
export async function startUpload(conn: Source, io: BackendIo, p: UploadPayload, emit: Emit): Promise<true> {
  const size = await io.fileSize(p.path)
  if (size === null) throw new Error(p.dropped ? 'The dropped item could not be read; nothing was uploaded' : 'The file could not be read')
  void runUpload(conn, io, p, size, emit)
  return true
}

/** Upload one local file; progress and outcome all travel by events — the invoke acknowledgment went out long ago */
async function runUpload(conn: Source, io: BackendIo, p: UploadPayload, size: number, emit: Emit): Promise<void> {
  const { job, name, bucket, key, contentType } = p
  const client = clientFor(conn)
  try {
    if (size < MULTIPART_FROM) {
      emit('upload:part', { job, name, done: 1, total: 1 })
      const bytes = await io.readRange(p.path, 0, size)
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType }))
    } else {
      const total = Math.ceil(size / PART_SIZE)
      const created = await client.send(
        new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: contentType })
      )
      const uploadId = created.UploadId ?? ''
      const parts: { PartNumber: number; ETag?: string }[] = []
      try {
        for (let i = 0; i < total; i += 1) {
          const start = i * PART_SIZE
          const bytes = await io.readRange(p.path, start, Math.min(PART_SIZE, size - start))
          const out = await client.send(
            new UploadPartCommand({ Bucket: bucket, Key: key, UploadId: uploadId, PartNumber: i + 1, Body: bytes })
          )
          parts.push({ PartNumber: i + 1, ETag: out.ETag })
          emit('upload:part', { job, name, done: i + 1, total })
        }
        await client.send(
          new CompleteMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId, MultipartUpload: { Parts: parts } })
        )
      } catch (err) {
        // Giving up midway must first abort the multipart upload, or the endpoint keeps orphaned fragments nobody claims (billed by traffic and storage)
        try {
          await client.send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }))
        } catch {
          /* Failing to abort must not cover up the original error */
        }
        throw err
      }
    }
    emit('upload:done', { job, name, bytes: size })
  } catch (e) {
    emit('upload:error', { job, name, message: errorText(e) })
  }
}

/**
 * Download one object to a local path: receive while writing, no memory ceiling.
 *
 * This used to "receive the whole thing at once", which is why a 256 MB refusal line was
 * pinned (OS-015, deleted; note in the book). After the move into the backend process the
 * body is a stream, and writing to disk no longer needs the whole object in memory first.
 * A mid-flight disconnect must delete the partial file cleanly — leaving a "looks complete,
 * missing a piece" file is worse than an error (OS-063).
 */
export async function startDownload(conn: Source, io: BackendIo, p: DownloadPayload, emit: Emit): Promise<true> {
  void runDownload(conn, io, p, emit)
  return true
}

async function runDownload(conn: Source, io: BackendIo, p: DownloadPayload, emit: Emit): Promise<void> {
  const { job, bucket, key, destPath } = p
  const sink = io.sink(destPath)
  try {
    const out = await clientFor(conn).send(new GetObjectCommand({ Bucket: bucket, Key: key }))
    for await (const chunk of bodyChunks(out.Body)) await sink.append(chunk)
    const bytes = await sink.finish()
    emit('download:done', { job, name: p.name, bytes })
  } catch (e) {
    await sink.abort().catch(() => undefined)
    emit('download:error', { job, name: p.name, message: errorText(e) })
  }
}

/**
 * Chop the object body the endpoint returned into byte chunks.
 *
 * On the Node side this body has changed shape across SDK versions (node:Readable → web
 * ReadableStream); both generations support `for await`. If an implementation with only a
 * whole-read API shows up, fall back to reading it in one gulp — such a fallback can only
 * come from an SDK shape we have not seen, and carrying on normally beats silently losing
 * data.
 */
async function* bodyChunks(body: unknown): AsyncGenerator<Uint8Array> {
  if (!body) return
  const it = body as AsyncIterable<Uint8Array | string> | { transformToByteArray(): Promise<Uint8Array> }
  if (Symbol.asyncIterator in Object(it)) {
    for await (const chunk of it as AsyncIterable<Uint8Array | string>) {
      yield typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk
    }
    return
  }
  const whole = body as { transformToByteArray(): Promise<Uint8Array> }
  yield await whole.transformToByteArray()
}

/* ---------------- Method table ---------------- */

const handlers: Record<string, (payload: any, io: BackendIo, emit: Emit) => unknown | Promise<unknown>> = {
  listBuckets: (p) => listBuckets(p.conn),
  listObjects: (p) => listObjects(p.conn, p.bucket, p.prefix, p.token),
  head: (p) => headObject(p.conn, p.bucket, p.key),
  getBytes: (p) => getObjectBytes(p.conn, p.bucket, p.key),
  putDirMarker: async (p) => (await putDirMarker(p.conn, p.bucket, p.key), true),
  dirMarkerExists: (p) => dirMarkerExists(p.conn, p.bucket, p.key),
  copyObject: async (p) => (await copyObject(p.conn, p.bucket, p.sourceKey, p.destKey), true),
  deleteObject: async (p) => (await deleteObject(p.conn, p.bucket, p.key), true),
  createBucket: async (p) => (await createBucket(p.conn, p.bucket), true),
  presignGet: (p) => presignGet(p.conn, p.bucket, p.key),
  upload: (p, io, emit) => startUpload(p.conn, io, p, emit),
  download: (p, io, emit) => startDownload(p.conn, io, p, emit)
}

/**
 * Where one call lands. Whatever is thrown out is meant to be the plain sentence the user
 * reads — SDK objects and stack traces must never leave through this door (`backend.ts`
 * puts the message into the reply).
 */
export async function handle(method: string, payload: unknown, io: BackendIo, emit: Emit): Promise<unknown> {
  const fn = handlers[method]
  if (!fn) throw new Error(`Method the backend does not know: ${method}`)
  try {
    return await fn(payload ?? {}, io, emit)
  } catch (e) {
    throw new Error(e instanceof Error ? errorText(e) : String(e))
  }
}

/**
 * Errors thrown by the SDK are JS objects (`$metadata`, `Code` and friends); the UI must
 * read one sentence. "Cannot reach the endpoint" and "wrong keys" demand completely
 * different next steps, so they are spoken apart here.
 * The wording moved over unchanged in meaning — these remain the sentences the user sees (book OS-003 family).
 */
export function errorText(error: unknown): string {
  const e = error as { name?: string; message?: string; $metadata?: { httpStatusCode?: number }; Code?: string }
  const name = e?.name ?? ''
  const code = e?.Code ?? ''
  const status = e?.$metadata?.httpStatusCode ?? 0

  if (name === 'NoSuchBucket' || code === 'NoSuchBucket') return 'This bucket does not exist'
  if (status === 403 || name === 'AccessDenied' || code === 'AccessDenied') return 'The endpoint rejected this key (403)'
  if (status === 404) return 'Not found on the endpoint (404)'
  // Wrong port, service not running, unresolvable address, cut mid-download — Node phrases these differently; they all land on "cannot reach"
  // (`premature close` and `aborted` are Node's own words when a stream runs out mid-way — the OS-063 field check read `aborted`)
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|socket hang up|premature close|aborted|network|ERR_/i.test(`${name} ${e?.message ?? ''}`)) {
    return `Cannot reach the endpoint (${e?.message ?? name})`
  }
  if (name === 'SignatureDoesNotMatch' || code === 'SignatureDoesNotMatch') {
    return 'Signature mismatch: wrong Secret Key or region'
  }
  const message = (e?.message ?? '').trim()
  return message === '' ? 'The endpoint returned an unrecognized error' : message
}
