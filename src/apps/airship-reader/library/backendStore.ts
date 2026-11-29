/**
 * Reader 自己的书库：索引、导入判重、封面、进度——**后端的业务全在这里**。
 *
 * 盘上的事都交给一张 `LibraryIo`：`backend.ts` 用 node:fs 喂它（随包自带的后端进程，
 * 数据目录从 `AIRSHIP_DATA_DIR` 拿）；用例把同一份 `handle` 接在替身的内存卷上跑，
 * 测的就是真后端的逻辑本身，不是另抄的一份。
 *
 * 对外的方法（渲染侧 library/index.ts 是唯一说话人）：
 *   load                        → BookRecord[]        索引没有就是空表；版本不对喊那句删索引重导的话
 *   save   {books}                                     整份重写 library.json（串行，不互相踩）
 *   add    {sourcePath, …}      → BookRecord           判重在前、拷贝在后；封面字节从渲染侧来（base64）
 *   remove {id}                 → null                 索引先落盘，副本删不动就算了
 *   progress {id, progress}     → null
 *   cover  {id}                 → data URL | null      封面字节转成 <img> 直接能用的地址
 *   sizeOf {path}               → number | null        导入前拿源文件大小（判重与读不到的判据）
 *   range  {path|rel|id, start, length} → base64       foliate 的随机读：一次一截，不整本进内存
 *
 * 契约带版本：公开 API 变更要升 `LIBRARY_API_VERSION`；
 * 持久结构自己也有 version（library.json 里那个）。
 *
 * 数据落在应用数据目录的 library/ 下（`~/.airship/data/airship-reader/library/`）：
 *   library.json        书目索引
 *   files/<id><ext>     书的本体（导入时拷进来，不依赖用户原路径还活着）
 *   covers/<id>.<ext>   封面图
 *
 * 书库只负责"存"和"索引"。元数据和封面由导入方提供：
 * Reader 用 foliate-js 读 EPUB/MOBI 的 metadata 与封面，所以字节要能回到渲染侧。
 * 这样书库不绑任何渲染库。
 */

export const LIBRARY_API_VERSION = 1

/** 格式是书库自己的领域概念（它就是个书库） */
export type BookFormat = 'epub' | 'mobi'

/**
 * 每本书的附加信息。
 *
 * 刻意做成开放键值而不是给每个格式加一个专属字段：
 * foliate 系有 sections，别的格式还有别的。
 * 一旦在 BookRecord 上写某个格式专有的键，书库就开始替一种格式说话了。
 * 键名由调用方自己维护，本模块只保证存得下、读得出。
 */
export type BookMeta = Record<string, number | string>

export interface BookProgress {
  /** 节序号（foliate 的 section index） */
  section: number
  /** 节内进度 0~1 */
  fraction: number
  /** EPUB 的 CFI，续读优先用它；拿不到就退回 section+fraction */
  cfi: string | null
  updatedAt: string
}

export interface BookRecord {
  id: string
  title: string
  author: string
  format: BookFormat
  /** 相对书库根目录：files/<id><ext> */
  file: string
  /** 相对书库根目录：covers/<id>.<ext>，无封面为 null */
  cover: string | null
  size: number
  addedAt: string
  progress: BookProgress | null
  /** 附加信息，见 BookMeta */
  meta: BookMeta
}

interface LibraryFile {
  version: number
  books: BookRecord[]
}

/**
 * 持久结构版本。
 *
 * v1 → v2：BookRecord 的 `pages`（格式专有）换成通用 `meta`。
 * 不做静默迁移，也不写兼容字段——版本对不上就明确报错，
 * 让"删掉 library.json 重新导入"成为唯一出路。
 * 迁移代码是长期负债，自用阶段不值得背。
 */
const DATA_VERSION = 2

const INDEX = 'library.json'

/** 后端要碰盘的那几件事——真后端一份 node:fs 的，用例一份内存的 */
export interface LibraryIo {
  /** 书库根目录下的相对路径拼成绝对路径（越不出这个目录） */
  libraryPath(...segments: string[]): string
  /** 读不到（没有这个文件）就 null */
  readBytes(path: string): Promise<Uint8Array | null>
  /** 只读一截：大书不该为取一节把整本读进内存 */
  readRange(path: string, start: number, length: number): Promise<Uint8Array | null>
  /** 写之前把父目录带出来 */
  writeBytes(path: string, data: Uint8Array): Promise<void>
  /** 从书库外的绝对路径拷进来 */
  copyIn(source: string, target: string): Promise<void>
  removeFile(path: string): Promise<void>
  /** 文件不存在给 null */
  fileSize(path: string): Promise<number | null>
}

export interface BackendAddInput {
  sourcePath: string
  format: BookFormat
  title: string
  author: string
  meta?: BookMeta
  /** 封面字节的 base64；不提供则无封面 */
  coverB64?: string
  coverExt?: string
}

let writeQueue: Promise<void> = Promise.resolve()

function serialize(file: LibraryFile): string {
  return `${JSON.stringify(file, null, 2)}\n`
}

async function readText(io: LibraryIo, path: string): Promise<string | null> {
  const bytes = await io.readBytes(path)
  return bytes === null ? null : new TextDecoder('utf-8').decode(bytes)
}

async function indexPathOf(io: LibraryIo): Promise<string> {
  return io.libraryPath(INDEX)
}

async function load(io: LibraryIo): Promise<BookRecord[]> {
  const text = await readText(io, await indexPathOf(io))
  if (text === null) return []

  const parsed = JSON.parse(text) as Partial<LibraryFile>
  if (!parsed || !Array.isArray(parsed.books)) throw new Error('书库索引格式不正确')

  if (parsed.version !== DATA_VERSION) {
    throw new Error(
      `书库索引是 v${parsed.version ?? '?'}，本包只认 v${DATA_VERSION}。` +
        '删掉 ~/.airship/data/airship-reader/library/library.json 后重新导入书籍即可（书本体和封面不用动）。'
    )
  }

  return parsed.books.filter((b): b is BookRecord => Boolean(b && typeof b.id === 'string'))
}

function save(io: LibraryIo, books: BookRecord[]): Promise<void> {
  const pending = writeQueue
    .catch(() => undefined)
    .then(async () => {
      const path = await indexPathOf(io)
      await io.writeBytes(path, new TextEncoder().encode(serialize({ version: DATA_VERSION, books })))
    })
  writeQueue = pending.catch(() => undefined)
  return pending
}

function createBookId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function extOf(path: string, fallback: string): string {
  const m = /\.([a-z0-9]{1,5})$/i.exec(path)
  return m?.[1]?.toLowerCase() ?? fallback
}

/** 书库里的位置（files/… 与 covers/…）换成绝对路径 */
function absOf(io: LibraryIo, rel: string): string {
  return io.libraryPath(rel)
}
const COVER_MIME: Record<string, string> = {
  png: 'image/png',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif'
}

function mimeOf(rel: string): string {
  const ext = rel.split('.').pop()?.toLowerCase() ?? 'jpg'
  return COVER_MIME[ext] ?? 'image/jpeg'
}

/**
 * 一次随机读的定位：
 *   path — 磁盘上的绝对路径（对话框选来的原文件，导入前 foliate 要读它）
 *   rel  — 书库根目录内的相对位置
 *   id   — 书目的 id，读的是书库里那份副本
 * 后端是应用自己随包带的 Node 进程，路径由它自己拼，桥面上没有文件闸。
 */
async function locate(io: LibraryIo, payload: { id?: string; path?: string; rel?: string }): Promise<string> {
  if (typeof payload.path === 'string' && payload.path !== '') return payload.path
  if (typeof payload.rel === 'string' && payload.rel !== '') return absOf(io, payload.rel)
  const book = (await load(io)).find((b) => b.id === payload.id)
  if (!book) throw new Error(`书库里没有这本书：${String(payload.id)}`)
  return absOf(io, book.file)
}

const handlers: Record<string, (payload: any, io: LibraryIo) => unknown | Promise<unknown>> = {
  load: (_p, io) => load(io),

  save: async ({ books }, io) => {
    await save(io, books as BookRecord[])
    return null
  },

  /** 把外部文件拷进书库并登记。返回新记录；重复导入返回已有记录。 */
  add: async (input, io) => {
    const books = await load(io)

    // 判重放在拷贝之前：先拷再删的话，Windows 偶尔会短暂锁住刚建的文件，
    // 删不掉就留下一个谁也不认的孤儿副本。不拷就不必删。
    const size = (await io.fileSize(input.sourcePath)) ?? 0
    const dup = books.find((b) => b.size === size && b.title === input.title)
    if (dup) return dup

    const id = createBookId()
    const ext = extOf(input.sourcePath, input.format as BookFormat)
    const fileRel = `files/${id}.${ext}`
    await io.copyIn(input.sourcePath, absOf(io, fileRel))

    let coverRel: string | null = null
    if (typeof input.coverB64 === 'string' && input.coverB64 !== '') {
      const cext = input.coverExt ?? 'jpg'
      coverRel = `covers/${id}.${cext}`
      await io.writeBytes(absOf(io, coverRel), fromB64(input.coverB64 as string))
    }

    const record: BookRecord = {
      id,
      title: input.title,
      author: input.author,
      format: input.format as BookFormat,
      file: fileRel,
      cover: coverRel,
      size,
      addedAt: new Date().toISOString(),
      progress: null,
      meta: (input.meta ?? {}) as BookMeta
    }

    await save(io, [record, ...books])
    return record
  },

  remove: async ({ id }, io) => {
    const books = await load(io)
    const target = books.find((b) => b.id === id)
    if (!target) return null

    await save(io, books.filter((b) => b.id !== id))
    await io.removeFile(absOf(io, target.file)).catch(() => undefined)
    if (target.cover) await io.removeFile(absOf(io, target.cover)).catch(() => undefined)
    return null
  },

  progress: async ({ id, progress }, io) => {
    const books = await load(io)
    await save(
      io,
      books.map((b) => (b.id === id ? { ...b, progress: (progress ?? null) as BookProgress | null } : b))
    )
    return null
  },

  /** 封面转成能直接给 `<img>` 用的地址；书库里没有这本书或没有封面就 null */
  cover: async ({ id }, io) => {
    const book = (await load(io)).find((b) => b.id === id)
    if (!book?.cover) return null
    const bytes = await io.readBytes(absOf(io, book.cover))
    if (bytes === null) return null
    return `data:${mimeOf(book.cover)};base64,${toB64(bytes)}`
  },

  sizeOf: async ({ path, rel, id }, io) => await io.fileSize(await locate(io, { path, rel, id })),

  range: async ({ id, path, rel, start, length }, io) => {
    const target = await locate(io, { id, path, rel })
    const from = Math.max(0, Number(start) || 0)
    const want = Math.max(0, Number(length) || 0)
    if (want === 0) return ''
    const bytes = await io.readRange(target, from, want)
    return bytes === null ? '' : toB64(bytes)
  }
}

/** 一次调用。回给人听的永远是人话——方法不认或盘上的事炸了，都让异常消息原样上界面 */
export async function handle(method: string, payload: unknown, io: LibraryIo): Promise<unknown> {
  const handler = handlers[method]
  if (!handler) throw new Error(`后端不认的方法：${method}`)
  return handler(payload ?? {}, io)
}

/* ---------------- base64：字节过消息面的唯一编码 ----------------
 *
 * 后端与渲染侧之间只走结构化克隆的字符串，不赌 TypedArray 能不能跨进程：
 * 一截书是 64KB 量级，多出来的三分之一在本地进程间不算代价。
 * Buffer 在真后端（node）与用例（vitest 的 node 环境）里都有。
 */
function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

function fromB64(b64: string): Uint8Array {
  const buf = Buffer.from(b64, 'base64')
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}
