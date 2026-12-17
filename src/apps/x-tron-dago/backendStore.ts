import { formatFileStamp } from './time'
import { isTask, normalizeImportedTasks, type ExportFile, type Task, type TaskFile } from './types'

/**
 * All backend business — pure functions; disk work goes through one io object.
 *
 * `backend.ts` feeds it the real filesystem; the test cases wire the same `handle` to the fake
 * volume, so what gets tested is the real backend's logic, not a second transcription of it.
 *
 * Public methods (renderer-side storage.ts is the only speaker):
 *   load                → Task[]            no data file means an empty list; wrong shape raises "local data format is invalid"
 *   save   {tasks}                            rewrites all of dagogo.json (the byte-compatible mobile shape)
 *   export {tasks, target} → written name    the four-key export structure cross-reads with the mobile app
 *   import {path}        → Task[]            accepts both a bare array and {tasks:[…]}
 *   setBackground {source} → stored name     copies the picked image into the data dir
 *   clearBackground {fileName}                only touches its own prefix, leaves anything else alone
 *   backgroundUrl {fileName} → file:/// URL   the renderer uses it as the background
 */

const DATA_FILE = 'dagogo.json'
const BACKGROUND_PREFIX = 'background-'

/** The disk touches the backend needs — real fs in production, in-memory in the test cases. */
export interface BackendIo {
  /** Absolute path of that name inside the data directory */
  dataPath(name: string): string
  /** Null when it can't be read — "no such file" and "unreadable" are not distinguished here */
  readText(path: string): Promise<string | null>
  writeText(path: string, text: string): Promise<void>
  copyFile(source: string, target: string): Promise<void>
  removeFile(path: string): Promise<void>
}

function serialize(file: TaskFile | ExportFile): string {
  return `${JSON.stringify(file, null, 2)}\n`
}

/** Only a 2–5 char alphanumeric extension earns its way into the file name; jpeg collapses to jpg, unknown becomes jpg */
function imageExtension(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (/^[a-z0-9]{2,5}$/.test(ext)) return ext === 'jpeg' ? 'jpg' : ext
  return 'jpg'
}

/** The list inside the data file: say so when the shape is wrong — no guessing, no silent wipe */
async function readTasks(io: BackendIo): Promise<Task[]> {
  const text = await io.readText(io.dataPath(DATA_FILE))
  if (text === null) return []

  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as TaskFile).tasks)) {
    throw new Error('local data format is invalid')
  }
  return (parsed as TaskFile).tasks.filter(isTask)
}

const handlers: Record<string, (payload: any, io: BackendIo) => unknown | Promise<unknown>> = {
  load: (_p, io) => readTasks(io),

  save: async ({ tasks }, io) => {
    await io.writeText(io.dataPath(DATA_FILE), serialize({ version: 1, tasks: tasks as Task[] }))
    return null
  },

  export: async ({ tasks, target }, io) => {
    const now = new Date()
    const file: ExportFile = {
      app: '打勾勾',
      version: 1,
      exportedAt: now.toISOString(),
      tasks: tasks as Task[]
    }
    await io.writeText(target, serialize(file))
    return target.split(/[\\/]/).pop() ?? `dagogo-${formatFileStamp(now)}.json`
  },

  import: async ({ path }, io) => {
    const text = await io.readText(path)
    if (text === null) throw new Error("the file can't be read or is gone")
    return normalizeImportedTasks(JSON.parse(text))
  },

  setBackground: async ({ source }, io) => {
    const fileName = `${BACKGROUND_PREFIX}${Date.now()}.${imageExtension(source)}`
    await io.copyFile(source, io.dataPath(fileName))
    return fileName
  },

  clearBackground: async ({ fileName }, io) => {
    // Only delete files under our own prefix; other names stay untouched even if present. Silently tolerate a failed delete.
    if (typeof fileName !== 'string' || !fileName.startsWith(BACKGROUND_PREFIX)) return null
    await io.removeFile(io.dataPath(fileName)).catch(() => undefined)
    return null
  },

  backgroundUrl: ({ fileName }, io) => {
    if (typeof fileName !== 'string' || fileName === '') return null
    // Windows backslash paths become file:///C:/… form
    const normalized = io.dataPath(fileName).replace(/\\/g, '/')
    return `file:///${normalized.replace(/^\/+/, '')}`
  }
}

/** One call. What comes back to humans is always plain speech — unknown method or disk failure, the exception message surfaces verbatim. */
export async function handle(method: string, payload: unknown, io: BackendIo): Promise<unknown> {
  const handler = handlers[method]
  if (!handler) throw new Error(`unrecognized backend method: ${method}`)
  return handler(payload ?? {}, io)
}
