import { handle, type BackendIo } from '../../backendStore'
import { TestAirship } from '@airship/sdk/testing'

/**
 * The backend's disk work is attached to the stand-in's volume: the same vol, so the tests'
 * seed / text / vol.has assertions keep working as before.
 *
 * The tests run the **real handle** from `backendStore.ts` — null when unreadable, that plain
 * sentence thrown when a write fails;
 * the judgement lives inside the backend business logic, not in a second copy written by the stand-in.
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

/** The stand-in with the backend answers wired up: the other options go to TestAirship untouched */

export function albedoFake(over: ConstructorParameters<typeof TestAirship>[0]): TestAirship {
  return new TestAirship({
    ...over,
    backend: (method, payload, _ctl, test) => handle(method, payload, fakeIo(test))
  })
}
