import { MONTHS, WEEKDAYS, phrase } from './lang'
import type { Lang } from '@airship/app-kit'

/**
 * Time formatting. The stored data format stays byte-identical to the Expo version; only the display
 * follows the language. The weekday / month words and the "added" / "done" phrases live in `lang.ts`
 * keyed by language — the English side is what the DG book pins verbatim.
 *
 * This module also rides into the bundled backend (backend.ts → backendStore.ts → formatFileStamp),
 * so everything it pulls in stays type-only or plain data — no renderer machinery.
 */

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function formatStamp(lang: Lang, value: string, now: Date): string | null {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null

  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (isSameDay(date, now)) return clock
  return phrase(lang, 'fmt.stamp', { month: MONTHS[lang][date.getMonth()], day: date.getDate(), clock })
}

export function formatHeaderDate(lang: Lang, date = new Date()): string {
  return phrase(lang, 'fmt.header', {
    month: MONTHS[lang][date.getMonth()],
    day: date.getDate(),
    wd: WEEKDAYS[lang][date.getDay()]
  })
}

export function formatTaskTimes(lang: Lang, createdAt: string, completedAt: string | null): string {
  const now = new Date()
  const created = formatStamp(lang, createdAt, now)
  const completed = completedAt ? formatStamp(lang, completedAt, now) : null
  return [created ? phrase(lang, 'time.added', { stamp: created }) : null, completed ? phrase(lang, 'time.done', { stamp: completed }) : null]
    .filter(Boolean)
    .join(' · ')
}

export function formatFileStamp(date: Date): string {
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  )
}

export function isToday(iso: string): boolean {
  return isSameDay(new Date(iso), new Date())
}
