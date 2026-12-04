import { once } from 'node:events'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * An in-memory fake S3 endpoint that plays "the network side" for the app's tests.
 *
 * Why a real HTTP server instead of swapping `fetch`: in tests the SDK picks the Node
 * transport tier (`NodeHttpHandler`), and swapping `fetch` never reaches it — requests
 * would still fly to whatever really runs on this machine, the 403 the UI reads out would
 * come from a real service, and a failing test would look like a fault of the double.
 * With a real server listening, the whole chain — signing, chunking, XML parsing — runs verbatim.
 *
 * It answers in S3's wire format, not in our imagination:
 *   - path style `/bucket/key`, with `list-type=2`, `uploads`, `partNumber`, `uploadId` in the query;
 *   - listings express "directories" via `CommonPrefixes` (an artifact of the delimiter query —
 *     endpoints have no directories);
 *   - errors come back as an `<Error><Code>…` XML blob plus a 4xx status.
 *
 * The browser transport (what the packaged window uses) is not verified here — that is
 * `just shot` against a real RustFS.
 */

/** Text or bytes: whatever the tests feed in */
export type Content = string | Uint8Array

export interface Stored {
  bytes: Uint8Array
  type: string
  /** milliseconds; the UI must be able to read out a modified time */
  mtime: number
  /**
   * The byte count reported outward, independent of what is actually stored.
   * A test staging "a 300 MB object" must not really allocate 300 MB — size is what the
   * endpoint reports, and the criteria follow the reported number.
   */
  sizeHint?: number
}

export interface SeedObject {
  body: Content
  type?: string
  mtime?: number
  sizeHint?: number
}

interface Reply {
  status: number
  headers: Record<string, string>
  body: Uint8Array | null
}

export interface StreamGet {
  bucket: string
  key: string
  /** the content-length we report: staging a 300 MB object without allocating 300 MB (OS-064) */
  totalBytes: number
  /** cut the connection after this many bytes — a download whose line dies halfway (OS-063) */
  cutAfterBytes?: number
  /** the chunk replayed over and over; defaults to 64 KB of zeros */
  chunk?: Uint8Array
}

let uploadSeq = 0

export class FakeS3 {
  /** bucket → key → content */
  readonly buckets = new Map<string, Map<string, Stored>>()
  /** requests seen so far; tests assert on it for "did it go out" and "how many parts" */
  readonly requests: Array<{ method: string; path: string; query: string }> = []
  /** when true, every answer is 403 — plays a rejected key */
  denyAll = false
  /** when true, every answer is 404 — plays "not on the endpoint" */
  missingAll = false
  /** when set, this object is streamed chunk by chunk, cutting the line at `cutAfterBytes` (OS-063 / OS-064) */
  streamGet: StreamGet | null = null

  private readonly uploads = new Map<string, { bucket: string; key: string; parts: Map<number, Uint8Array>; type: string }>()
  private server: Server | null = null

  constructor(seed: Record<string, Record<string, SeedObject>> = {}) {
    for (const [bucket, objects] of Object.entries(seed)) {
      const dir = this.buckets.set(bucket, new Map<string, Stored>()).get(bucket)!
      for (const [key, o] of Object.entries(objects)) {
        dir.set(key, {
          bytes: toBytes(o.body),
          type: o.type ?? '',
          mtime: o.mtime ?? Date.parse('2026-11-08T10:00:00.000Z'),
          ...(o.sizeHint === undefined ? {} : { sizeHint: o.sizeHint })
        })
      }
    }
  }

  /** start the server; returns an address you can type straight into the endpoint field */
  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      this.route(req, res).catch((err) => {
        // A teardown that kills the socket while a body is still arriving rejects the read with
        // "aborted" / ECONNRESET — that is the suite closing, not a finding. Anything else stays loud.
        const e = err as { code?: string; message?: string }
        if (e.code === 'ECONNRESET' || e.code === 'ERR_STREAM_PREMATURE_CLOSE' || e.message === 'aborted') return
        throw err
      })
    })
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve))
    const port = (this.server.address() as AddressInfo).port
    return `http://127.0.0.1:${port}`
  }

  async stop(): Promise<void> {
    const server = this.server
    if (!server) return
    this.server = null
    // the app-side SDK keeps connections alive; without killing them all, close hangs
    ;(server as Server & { closeAllConnections?: () => void }).closeAllConnections?.()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  /** what the object on the endpoint looks like now (tests assert "uploaded bytes match local") */
  object(bucket: string, key: string): Stored | undefined {
    return this.buckets.get(bucket)?.get(key)
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const method = (req.method ?? 'GET').toUpperCase()
    const path = decodeURIComponent(url.pathname)
    const body = await readRequest(req)
    this.requests.push({ method, path, query: url.search })

    const headers: Record<string, string> = {}
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers[name.toLowerCase()] = value
    }

    const cfg = this.streamGet
    if (cfg !== null && method === 'GET') {
      const seg = path.replace(/^\/+/, '').split('/')
      if (seg[0] === cfg.bucket && seg.slice(1).join('/') === cfg.key) {
        await this.streamObject(res, cfg)
        return
      }
    }

    const reply = this.dispatch(method, path, url.searchParams, body, headers)
    res.writeHead(reply.status, reply.headers)
    res.end(reply.body === null ? undefined : Buffer.from(reply.body))
  }

  /**
   * Stream the object out to the reported content-length: the same `chunk` written over and
   * over, staging a 300 MB giant without allocating it (OS-064); after `cutAfterBytes` written
   * the connection is destroyed — the rest never arrives, and the backend should read
   * 「Cannot reach the endpoint (」 and delete the half-written file (OS-063).
   */
  private async streamObject(res: ServerResponse, cfg: StreamGet): Promise<void> {
    const found = this.buckets.get(cfg.bucket)?.get(cfg.key)
    if (!found) {
      res.writeHead(404, { 'content-type': 'application/xml' })
      res.end(Buffer.from('<Error><Code>NoSuchKey</Code><Message>no such key</Message></Error>'))
      return
    }
    res.writeHead(200, {
      'content-length': String(cfg.totalBytes),
      'last-modified': new Date(found.mtime).toUTCString(),
      ...(found.type === '' ? {} : { 'content-type': found.type })
    })
    const src = cfg.chunk ?? new Uint8Array(64 * 1024)
    const cut = cfg.cutAfterBytes ?? cfg.totalBytes
    const head = Math.min(cut, cfg.totalBytes)
    let sent = 0
    while (sent < head) {
      const n = Math.min(src.byteLength, head - sent)
      const more = res.write(Buffer.from(src.buffer, src.byteOffset, n))
      sent += n
      if (!more && sent < head) await once(res, 'drain')
    }
    if (cut < cfg.totalBytes) {
      // cut mid-flight: let the bytes already written reach the other side, then tear down
      await new Promise((r) => setTimeout(r, 10))
      res.destroy()
      return
    }
    res.end()
  }

  private dispatch(method: string, path: string, query: URLSearchParams, body: Uint8Array, headers: Record<string, string>): Reply {
    if (this.denyAll) return xml(403, '<Error><Code>AccessDenied</Code><Message>nope</Message></Error>')
    if (this.missingAll) return xml(404, '<Error><Code>NoSuchKey</Code><Message>no</Message></Error>')

    const seg = path.replace(/^\/+/, '').split('/')
    const bucket = seg[0] ?? ''
    const key = seg.slice(1).join('/')

    if (path === '/' && method === 'GET') return this.listBuckets()
    if (key === '' && method === 'GET') return this.listObjects(bucket, query)
    if (key === '' && method === 'PUT') return this.createBucket(bucket)

    if (method === 'POST' && query.has('uploads')) return this.startUpload(bucket, key, headers)
    if (method === 'POST' && query.has('uploadId')) return this.completeUpload(query, body)
    if (method === 'PUT' && query.has('uploadId')) return this.uploadPart(query, body)
    if (method === 'DELETE' && query.has('uploadId')) {
      this.uploads.delete(query.get('uploadId') ?? '')
      return { status: 204, headers: {}, body: null }
    }

    if (method === 'HEAD') return this.head(bucket, key)
    if (method === 'GET') return this.getObject(bucket, key)
    if (method === 'PUT' && headers['x-amz-copy-source'] !== undefined) return this.copyObject(bucket, key, headers['x-amz-copy-source'])
    if (method === 'PUT') return this.putObject(bucket, key, body, headers)
    if (method === 'DELETE') return this.deleteObject(bucket, key)

    return xml(501, '<Error><Code>NotImplemented</Code><Message>this fake endpoint does not implement that</Message></Error>')
  }

  private listBuckets(): Reply {
    const rows = [...this.buckets.keys()]
      .sort()
      .map((n) => `<Bucket><Name>${esc(n)}</Name><CreationDate>2026-11-08T09:00:00.000Z</CreationDate></Bucket>`)
      .join('')
    return xml(200, `<ListAllMyBucketsResult><Buckets>${rows}</Buckets></ListAllMyBucketsResult>`)
  }

  /**
   * List one level by delimiter, keeping the books like a real endpoint: `max-keys` counts
   * **keys**, not rows — when several keys roll up into one `CommonPrefixes` row, a reply can
   * carry far fewer rows than keys were asked for (2026-11-20 RustFS field observation: the 50
   * tier returned only 25 directory rows). A directory is never split mid-group: when keys run
   * out, the rest of the current group is swallowed whole and the token lands on a group
   * boundary. Both `max-keys` and `continuation-token` are honored — the paging criteria need them.
   */
  private listObjects(bucket: string, query: URLSearchParams): Reply {
    const dir = this.buckets.get(bucket)
    if (!dir) return xml(404, '<Error><Code>NoSuchBucket</Code><Message>no such bucket</Message></Error>')
    const prefix = query.get('prefix') ?? ''
    const delimiter = query.get('delimiter') ?? ''
    const max = Number(query.get('max-keys') ?? '1000')
    const from = Number(query.get('continuation-token') ?? '0')

    const keys = [...dir.keys()].filter((k) => k.startsWith(prefix)).sort()
    const prefixes: string[] = []
    const entries: Array<{ key: string; obj: Stored }> = []
    let i = from
    let consumed = 0
    while (i < keys.length && consumed < max) {
      const key = keys[i]
      const rest = key.slice(prefix.length)
      if (delimiter !== '' && rest.includes(delimiter)) {
        const p = prefix + rest.slice(0, rest.indexOf(delimiter) + delimiter.length)
        prefixes.push(p)
        do {
          i += 1
          consumed += 1
        } while (i < keys.length && keys[i].startsWith(p))
      } else {
        entries.push({ key, obj: dir.get(key)! })
        i += 1
        consumed += 1
      }
    }
    const truncated = i < keys.length

    const body = [
      `<ListBucketResult><Name>${esc(bucket)}</Name><Prefix>${esc(prefix)}</Prefix>`,
      `<KeyCount>${prefixes.length + entries.length}</KeyCount><MaxKeys>${max}</MaxKeys>`,
      delimiter !== '' ? `<Delimiter>${esc(delimiter)}</Delimiter>` : '',
      `<IsTruncated>${truncated}</IsTruncated>`,
      truncated ? `<NextContinuationToken>${i}</NextContinuationToken>` : '',
      ...prefixes.map((p) => `<CommonPrefixes><Prefix>${esc(p)}</Prefix></CommonPrefixes>`),
      ...entries.map(
        (e) =>
          `<Contents><Key>${esc(e.key)}</Key><LastModified>${new Date(e.obj.mtime).toISOString()}` +
          `</LastModified><ETag>&quot;x&quot;</ETag><Size>${sizeOf(e.obj)}</Size>` +
          `<StorageClass>STANDARD</StorageClass></Contents>`
      ),
      '</ListBucketResult>'
    ].join('')
    return xml(200, body)
  }

  private createBucket(bucket: string): Reply {
    if (this.buckets.has(bucket)) {
      return xml(409, '<Error><Code>BucketAlreadyOwnedByYou</Code><Message>already exists</Message></Error>')
    }
    this.buckets.set(bucket, new Map<string, Stored>())
    return { status: 200, headers: { location: `/${bucket}` }, body: null }
  }

  private head(bucket: string, key: string): Reply {
    const found = this.buckets.get(bucket)?.get(key)
    if (!found) return xml(404, '<Error><Code>NoSuchKey</Code><Message>no such key</Message></Error>')
    return {
      status: 200,
      headers: {
        'content-length': String(sizeOf(found)),
        'last-modified': new Date(found.mtime).toUTCString(),
        ...(found.type === '' ? {} : { 'content-type': found.type })
      },
      body: null
    }
  }

  private getObject(bucket: string, key: string): Reply {
    const found = this.buckets.get(bucket)?.get(key)
    if (!found) return xml(404, '<Error><Code>NoSuchKey</Code><Message>no such key</Message></Error>')
    return {
      status: 200,
      headers: {
        'content-length': String(found.bytes.byteLength),
        'last-modified': new Date(found.mtime).toUTCString(),
        ...(found.type === '' ? {} : { 'content-type': found.type })
      },
      body: found.bytes
    }
  }

  private putObject(bucket: string, key: string, body: Uint8Array, headers: Record<string, string>): Reply {
    const dir = this.buckets.get(bucket)
    if (!dir) return xml(404, '<Error><Code>NoSuchBucket</Code><Message>no such bucket</Message></Error>')
    dir.set(key, { bytes: body, type: headers['content-type'] ?? '', mtime: Date.parse('2026-11-08T10:00:00.000Z') })
    return { status: 200, headers: { etag: '"one"' }, body: null }
  }

  private deleteObject(bucket: string, key: string): Reply {
    this.buckets.get(bucket)?.delete(key)
    return { status: 204, headers: {}, body: null }
  }

  /**
   * Server-side copy: `x-amz-copy-source` is `bucket/key`, the key percent-escaped per segment.
   * The rename path (copy + delete source) depends on it, so this answers with a real-looking
   * CopyObjectResult.
   */
  private copyObject(bucket: string, key: string, copySource: string): Reply {
    const dir = this.buckets.get(bucket)
    if (!dir) return xml(404, '<Error><Code>NoSuchBucket</Code><Message>no such bucket</Message></Error>')
    const seg = decodeURIComponent(copySource).replace(/^\/+/, '').split('/')
    const fromBucket = seg[0] ?? ''
    const fromKey = seg.slice(1).join('/')
    const found = this.buckets.get(fromBucket)?.get(fromKey)
    if (!found) return xml(404, '<Error><Code>NoSuchKey</Code><Message>no such source object</Message></Error>')
    dir.set(key, {
      bytes: found.bytes,
      type: found.type,
      mtime: Date.parse('2026-11-08T10:00:00.000Z'),
      ...(found.sizeHint === undefined ? {} : { sizeHint: found.sizeHint })
    })
    return xml(
      200,
      `<CopyObjectResult><ETag>&quot;one&quot;</ETag><LastModified>2026-11-08T10:00:00.000Z</LastModified></CopyObjectResult>`
    )
  }

  private startUpload(bucket: string, key: string, headers: Record<string, string>): Reply {
    uploadSeq += 1
    const id = `up-${uploadSeq}`
    this.uploads.set(id, { bucket, key, parts: new Map(), type: headers['content-type'] ?? '' })
    return xml(
      200,
      `<InitiateMultipartUploadResult><Bucket>${esc(bucket)}</Bucket><Key>${esc(key)}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`
    )
  }

  private uploadPart(query: URLSearchParams, body: Uint8Array): Reply {
    const upload = this.uploads.get(query.get('uploadId') ?? '')
    if (!upload) return xml(404, '<Error><Code>NoSuchUpload</Code><Message>no such multipart upload</Message></Error>')
    upload.parts.set(Number(query.get('partNumber')), body)
    return { status: 200, headers: { etag: `"p${query.get('partNumber')}"` }, body: null }
  }

  /** finalize: reassemble by the part-number list in the XML — a wrong part order should blow up right here */
  private completeUpload(query: URLSearchParams, body: Uint8Array): Reply {
    const upload = this.uploads.get(query.get('uploadId') ?? '')
    if (!upload) return xml(404, '<Error><Code>NoSuchUpload</Code><Message>no such multipart upload</Message></Error>')
    const text = new TextDecoder().decode(body)
    const numbers = [...text.matchAll(/<PartNumber>(\d+)<\/PartNumber>/g)].map((m) => Number(m[1]))
    const chunks = numbers.map((n) => upload.parts.get(n) ?? new Uint8Array())
    const total = chunks.reduce((sum, c) => sum + c.byteLength, 0)
    const merged = new Uint8Array(total)
    let at = 0
    for (const c of chunks) {
      merged.set(c, at)
      at += c.byteLength
    }
    this.buckets.get(upload.bucket)?.set(upload.key, { bytes: merged, type: upload.type, mtime: Date.parse('2026-11-08T10:00:00.000Z') })
    this.uploads.delete(query.get('uploadId') ?? '')
    return xml(
      200,
      `<CompleteMultipartUploadResult><Bucket>${esc(upload.bucket)}</Bucket><Key>${esc(upload.key)}</Key><ETag>&quot;all&quot;</ETag></CompleteMultipartUploadResult>`
    )
  }
}

function xml(status: number, body: string): Reply {
  return { status, headers: { 'content-type': 'application/xml' }, body: new TextEncoder().encode(body) }
}

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** the size we report: sizeHint if set, otherwise the real byte count */
function sizeOf(stored: Stored): number {
  return stored.sizeHint ?? stored.bytes.byteLength
}

export function toBytes(content: Content): Uint8Array {
  if (typeof content === 'string') return new TextEncoder().encode(content)
  return content
}

async function readRequest(req: IncomingMessage): Promise<Uint8Array> {
  const chunks: Buffer[] = []
  for await (const part of req) chunks.push(part as Buffer)
  return new Uint8Array(Buffer.concat(chunks))
}
