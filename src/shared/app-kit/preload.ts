import { contextBridge, ipcRenderer, webUtils } from 'electron'

interface Envelope<T> {
  ok: boolean
  value?: T
  error?: string
}

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const res = (await ipcRenderer.invoke(channel, ...args)) as Envelope<T>
  if (!res || res.ok !== true) throw new Error(res?.error ?? `no result from ${channel}`)
  return res.value as T
}

const listeners = new Set<(event: unknown) => void>()
ipcRenderer.on('app:event', (_e, event) => {
  for (const fn of [...listeners]) fn(event)
})

contextBridge.exposeInMainWorld('airship', {
  paths: () => call('app:paths'),
  settings: {
    get: <T>(key: string, fallback: T) => call<T>('app:settings:get', key, fallback),
    set: <T>(key: string, value: T) => call<void>('app:settings:set', key, value),
    dump: () => call<Record<string, unknown>>('app:settings:dump')
  },
  dialog: {
    openFiles: (options?: unknown) => call<string[] | null>('app:dialog:openFiles', options ?? {}),
    openDirectory: (options?: unknown) => call<string | null>('app:dialog:openDirectory', options ?? {}),
    saveFile: (options?: unknown) => call<string | null>('app:dialog:saveFile', options ?? {})
  },
  files: {
    pathFor: (file: File) => webUtils.getPathForFile(file)
  },
  backend: {
    invoke: <T>(method: string, payload?: unknown) => call<T>('app:backend:invoke', method, payload)
  },
  window: {
    setTitle: (title: string | null) => call<void>('app:window:setTitle', title),
    minimize: () => call<void>('app:window:minimize'),
    toggleMaximize: () => call<void>('app:window:toggleMaximize'),
    close: () => call<void>('app:window:close'),
    isMaximized: () => call<boolean>('app:window:isMaximized')
  },
  on: (listener: (event: unknown) => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
})
