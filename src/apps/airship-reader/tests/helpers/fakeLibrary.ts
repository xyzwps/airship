import { handle, type LibraryIo } from '../../library/backendStore'
import { TestAirship } from '@airship/sdk/testing'

/**
 * 书库后端的代盘：把 `backendStore.ts` 那份**真 handle** 接在 TestAirship 的内存卷上。
 *
 * 渲染侧的 library/index.ts 只剩转发（每个动词是一次 api.backend.invoke），
 * 盘上的判据全在 handle 里——用例跑的就是真后端那份逻辑，不是另抄的一份。
 * 卷仍是替身那一份 `vol`，所以用例的 `seed` / `text` / `vol.has` 断言照旧好使。
 */

/** 书库根目录：替身的 data 目录 + library/，与 backend.ts 里那个 LIBRARY_ROOT 同形 */
export const LIB = '/fake/.airship/data/airship-reader/library'

export function fakeLibraryIo(fake: TestAirship): LibraryIo {
  const bytesOf = (hit: string | Uint8Array | undefined): Uint8Array | null =>
    hit === undefined ? null : typeof hit === 'string' ? new TextEncoder().encode(hit) : hit

  return {
    libraryPath: (...segments) => [LIB, ...segments].join('/'),

    readBytes: async (path) => bytesOf(fake.vol.get(path)),

    readRange: async (path, start, length) => {
      const all = bytesOf(fake.vol.get(path))
      if (all === null) return null
      return all.subarray(Math.max(0, start), Math.min(all.length, start + Math.max(0, length)))
    },

    writeBytes: async (path, data) => {
      fake.vol.set(path, data)
    },

    copyIn: async (source, target) => {
      const hit = fake.vol.get(source)
      if (hit === undefined) throw new Error(`读不到 ${source}`)
      fake.vol.set(target, hit)
    },

    removeFile: async (path) => {
      fake.vol.delete(path)
    },

    fileSize: async (path) => bytesOf(fake.vol.get(path))?.length ?? null
  }
}

/** 装好书库后端的替身：id 固定是 reader，其余选项原样递给 TestAirship */
export function libraryShelf(
  over: { picks?: Array<string[] | string | null>; files?: Record<string, string | Uint8Array> } = {}
): TestAirship {
  return new TestAirship({
    id: 'airship-reader',
    ...over,
    backend: (method, payload, _ctl, test) => handle(method, payload, fakeLibraryIo(test))
  })
}
