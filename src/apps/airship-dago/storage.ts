import type { AppApi } from '@airship/contract'
import { formatFileStamp } from './time'
import type { Task } from './types'

/**
 * Storage layer — just a thin skin; everything on disk lives in the app's own backend (`backend.ts`).
 *
 * Only two things still belong to the renderer: the system dialogs only the renderer can reach
 * (pick a location, pick a file), and handing the picked paths to the backend. The bridge exposes
 * no file surface — reads and writes all happen inside that backend process.
 *
 * Rapid-fire checking can no longer have a later write clobber an earlier one: the backend handles
 * messages strictly in arrival order, so the serial queue that used to enforce ordering on the
 * renderer side retired with it.
 */

export function loadTasks(api: AppApi): Promise<Task[]> {
  return api.backend.invoke<Task[]>('load')
}

export function saveTasks(api: AppApi, tasks: Task[]): Promise<void> {
  return api.backend.invoke<void>('save', { tasks })
}

/** Dialog copy is the renderer's (it lives in the dictionary); this layer only receives it translated. */
export interface DialogLabels {
  title: string
  filterName: string
}

/** Export to a user-picked location. Returns the file name; null when the user cancels. */
export async function exportToFile(api: AppApi, tasks: Task[], labels: DialogLabels): Promise<string | null> {
  const target = await api.dialog.saveFile({
    title: labels.title,
    defaultPath: `dagogo-${formatFileStamp(new Date())}.json`,
    filters: [{ name: labels.filterName, extensions: ['json'] }]
  })
  if (!target) return null
  return api.backend.invoke<string>('export', { tasks, target })
}

/** Import from a user-picked JSON file. Returns null when cancelled. */
export async function importFromFile(api: AppApi, labels: DialogLabels): Promise<Task[] | null> {
  const picked = await api.dialog.openFiles({
    title: labels.title,
    multiple: false,
    filters: [{ name: labels.filterName, extensions: ['json'] }]
  })
  if (!picked || picked.length === 0) return null
  return api.backend.invoke<Task[]>('import', { path: picked[0]! })
}

/* ---------- Background image ---------- */

/** Pick an image, let the backend copy it into the app data dir, return the stored file name. Null on cancel. */
export async function pickBackground(api: AppApi, labels: DialogLabels): Promise<string | null> {
  const picked = await api.dialog.openFiles({
    title: labels.title,
    multiple: false,
    filters: [{ name: labels.filterName, extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
  })
  if (!picked || picked.length === 0) return null
  return api.backend.invoke<string>('setBackground', { source: picked[0]! })
}

export function deleteBackground(api: AppApi, fileName: string | null): Promise<void> {
  if (!fileName) return Promise.resolve()
  return api.backend.invoke<void>('clearBackground', { fileName }).then(() => undefined)
}

/** Turn the stored file name into the echo URL the backend hands back (file:/// + absolute path). */
export function backgroundUrl(api: AppApi, fileName: string | null): Promise<string | null> {
  if (!fileName) return Promise.resolve(null)
  return api.backend.invoke<string | null>('backgroundUrl', { fileName })
}
