import { handleFile, isFileMethod, type BackendIo } from '../../backendStore'
import { TestAirship } from '@airship/sdk/testing'

/**
 * 后端那五个文件动词接到替身的内存卷上：跑的是 `backendStore.ts` 那份**真判据**，
 * 卷仍是 TestAirship 那一份，所以用例的 `seed` / `vol.set` / `text` 断言照旧好使。
 *
 * 卷是平铺的 `路径 → 内容` 映射，"目录"就按前缀认：有条目落在 `path/` 下面，它就是个目录。
 */

function bytesOf(hit: string | Uint8Array | undefined): Uint8Array | null {
  return hit === undefined ? null : typeof hit === 'string' ? new TextEncoder().encode(hit) : hit
}

/** 平铺卷里的目录前缀（去掉结尾的分隔符） */
function dirPrefix(path: string): string {
  return `${path.replace(/[\\/]+$/, '')}/`
}

export function fakeFileIo(fake: TestAirship): BackendIo {
  return {
    stat: async (path) => {
      const hit = bytesOf(fake.vol.get(path))
      if (hit) return { size: hit.length, isDirectory: false }
      const prefix = dirPrefix(path)
      const dir = [...fake.vol.keys()].some((k) => k.startsWith(prefix) && k.length > prefix.length)
      return dir ? { size: 0, isDirectory: true } : null
    },

    readRange: async (path, start, length) => {
      const all = bytesOf(fake.vol.get(path))
      if (all === null) return null
      return all.subarray(Math.max(0, start), Math.min(all.length, start + Math.max(0, length)))
    },

    copy: async (source, target) => {
      const hit = fake.vol.get(source)
      if (hit === undefined) throw new Error(`读不到 ${source}`)
      fake.vol.set(target, hit)
    },

    remove: async (path) => {
      fake.vol.delete(path)
    },

    list: async (path) => {
      const prefix = dirPrefix(path)
      const names = new Set<string>()
      for (const key of fake.vol.keys()) {
        if (!key.startsWith(prefix)) continue
        const rest = key.slice(prefix.length)
        if (rest.length > 0 && !rest.includes('/') && !rest.includes('\\')) names.add(rest)
      }
      return names.size > 0 ? [...names] : null
    }
  }
}

/** 文件动词交给真 handle；不是文件动词回 null，由用例自己的应答表接管 */
export function answerFileCall(method: string, payload: unknown, test: TestAirship): Promise<unknown> | null {
  return isFileMethod(method) ? handleFile(method, payload, fakeFileIo(test)) : null
}
