import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'
import { dirname, resolve, sep } from 'node:path'
import { URL } from 'node:url'
import { unzipSync } from 'fflate'

/**
 * Asset download with SHA-256 verification, and safe zip extraction for app packages.
 */

const MAX_REDIRECTS = 5
const DOWNLOAD_TIMEOUT_MS = 120_000
const MAX_ZIP_ENTRIES = 20_000
const MAX_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024

function downloadOnce(url: string, dest: string, redirects: number): Promise<{ sha256: string; size: number }> {
  return new Promise((resolvePromise, reject) => {
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      reject(new Error(`invalid download URL: ${url}`))
      return
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      reject(new Error(`unsupported download URL (only http/https): ${url}`))
      return
    }
    const get = parsed.protocol === 'https:' ? httpsGet : httpGet
    const req = get(parsed, { headers: { 'User-Agent': 'airship-shop' } }, (res) => {
      const status = res.statusCode ?? 0
      const location = res.headers.location
      if (status >= 300 && status < 400 && typeof location === 'string' && location !== '') {
        res.resume()
        if (redirects <= 0) {
          reject(new Error(`too many redirects downloading ${url}`))
          return
        }
        let next: string
        try {
          next = new URL(location, parsed).toString()
        } catch {
          reject(new Error(`invalid redirect location from ${url}: ${location}`))
          return
        }
        downloadOnce(next, dest, redirects - 1).then(resolvePromise, reject)
        return
      }
      if (status !== 200) {
        res.resume()
        reject(new Error(`download failed (HTTP ${status}): ${url}`))
        return
      }
      const hash = createHash('sha256')
      let size = 0
      const out = createWriteStream(dest)
      let failed = false
      const fail = (e: Error): void => {
        if (failed) return
        failed = true
        res.destroy()
        out.destroy()
        reject(e)
      }
      res.on('data', (chunk: Buffer) => {
        hash.update(chunk)
        size += chunk.length
      })
      res.on('error', (e: Error) => fail(e))
      out.on('error', (e: Error) => fail(e))
      res.pipe(out)
      out.on('finish', () => {
        if (failed) return
        resolvePromise({ sha256: hash.digest('hex'), size })
      })
    })
    req.setTimeout(DOWNLOAD_TIMEOUT_MS, () => {
      req.destroy(new Error(`download timed out: ${url}`))
    })
    req.on('error', (e: Error) => reject(e))
  })
}

/** Download to dest, then check size + sha256 against the tap entry; a mismatch deletes the file */
export async function downloadVerified(
  url: string,
  expected: { sha256: string; size: number },
  dest: string
): Promise<void> {
  try {
    const got = await downloadOnce(url, dest, MAX_REDIRECTS)
    if (got.size !== expected.size) {
      throw new Error(`size mismatch: the tap says ${expected.size} bytes, the download is ${got.size}`)
    }
    if (got.sha256 !== expected.sha256) {
      throw new Error(`sha256 mismatch: the tap says ${expected.sha256}, the download is ${got.sha256}`)
    }
  } catch (e) {
    await rm(dest, { force: true }).catch(() => undefined)
    throw e
  }
}

/** Extract an app zip into destDir, refusing absolute paths and any entry escaping destDir */
export async function extractZip(zipFile: string, destDir: string): Promise<void> {
  const bytes = await readFile(zipFile)
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(new Uint8Array(bytes))
  } catch (e) {
    throw new Error(`the downloaded package is not a valid zip: ${e instanceof Error ? e.message : String(e)}`)
  }
  const entries = Object.entries(files)
  if (entries.length === 0) throw new Error('the downloaded package is empty')
  if (entries.length > MAX_ZIP_ENTRIES) throw new Error('the downloaded package has too many files')

  const root = resolve(destDir)
  await mkdir(root, { recursive: true })
  let total = 0
  for (const [rawName, data] of entries) {
    if (rawName.endsWith('/')) continue
    const rel = rawName.replace(/\\/g, '/')
    if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) {
      throw new Error(`unsafe path in package: ${rawName}`)
    }
    const parts = rel.split('/')
    if (parts.some((p) => p === '' || p === '.' || p === '..')) {
      throw new Error(`unsafe path in package: ${rawName}`)
    }
    total += data.byteLength
    if (total > MAX_UNCOMPRESSED_BYTES) throw new Error('the downloaded package is too large')
    const target = resolve(root, ...parts)
    if (!target.startsWith(root + sep)) {
      throw new Error(`unsafe path in package: ${rawName}`)
    }
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, data)
  }
}
