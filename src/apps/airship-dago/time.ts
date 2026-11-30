/** Time formatting. The stored data format stays byte-identical to the Expo version; only the display is English. */
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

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

function formatStamp(value: string, now: Date): string | null {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null

  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (isSameDay(date, now)) return clock
  return `${MONTHS[date.getMonth()]} ${date.getDate()} ${clock}`
}

export function formatHeaderDate(date = new Date()): string {
  return `${MONTHS[date.getMonth()]} ${date.getDate()} · ${WEEKDAYS[date.getDay()]}`
}

export function formatTaskTimes(createdAt: string, completedAt: string | null): string {
  const now = new Date()
  const created = formatStamp(createdAt, now)
  const completed = completedAt ? formatStamp(completedAt, now) : null
  return [created ? `${created} added` : null, completed ? `${completed} done` : null]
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
