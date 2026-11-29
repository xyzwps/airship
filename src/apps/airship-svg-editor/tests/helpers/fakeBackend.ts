import { handle, type BackendIo } from '../../backendStore'
import { TestAirship } from '@airship/sdk/testing'

/**
 * 后端的盘上事接到替身的卷上：同一份 vol，用例的 seed / text / vol.has 断言照旧好使。
 *
 * 用例跑的是 `backendStore.ts` 那份**真 handle**——读不到给 null、写失败抛那句人话，
 * 判据都在后端业务里，不是替身另抄的一份。
 */

const DATA_DIR = '/fake/.airship/data/airship-svg-editor'

export function fakeIo(fake: TestAirship): BackendIo {
  return {
    dataPath: (name) => `${DATA_DIR}/${name}`,

    readBytes: async (path) => {
      const hit = fake.vol.get(path)
      if (hit === undefined) return null
      return typeof hit === 'string' ? new TextEncoder().encode(hit) : hit
    },

    writeBytes: async (path, data) => {
      fake.vol.set(path, data)
    }
  }
}

/** 装好后端应答的替身：其余选项原样递给 TestAirship */
export function albedoFake(over: ConstructorParameters<typeof TestAirship>[0]): TestAirship {
  return new TestAirship({
    ...over,
    backend: (method, payload, _ctl, test) => handle(method, payload, fakeIo(test))
  })
}
