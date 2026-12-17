/** Data model identical to the Expo version, so export files stay interchangeable. */
export type Task = {
  id: string
  title: string
  createdAt: string
  completedAt: string | null
}

export type TaskFile = {
  version: 1
  tasks: Task[]
}

/** `app: '打勾勾'` is the mobile app's data-file literal — renaming it would break cross-import (DG-004). */
export type ExportFile = TaskFile & {
  app: '打勾勾'
  exportedAt: string
}

export const DEFAULT_ENCOURAGEMENT = 'One thing at a time, no rush.'

export function createId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function isTask(value: unknown): value is Task {
  if (!isRecord(value)) return false
  return (
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    typeof value.createdAt === 'string' &&
    (value.completedAt === null || typeof value.completedAt === 'string')
  )
}

/**
 * Import normalization. Same rules as the Expo version:
 * accept a bare array or { tasks: [] }; skip malformed entries and empty titles;
 * regenerate missing or duplicate ids so a key clash can't wedge the whole file.
 */
export function normalizeImportedTasks(value: unknown): Task[] {
  const source = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.tasks)
      ? value.tasks
      : null

  if (!source) throw new Error('this file is not Dago JSON data')

  const seen = new Set<string>()
  const tasks: Task[] = []

  for (const item of source) {
    if (!isTask(item)) continue
    const title = item.title.trim()
    if (!title) continue

    let id = item.id
    while (!id || seen.has(id)) id = createId()
    seen.add(id)

    tasks.push({ ...item, id, title })
  }

  if (tasks.length === 0) throw new Error('no importable to-dos in the file')
  return tasks
}
