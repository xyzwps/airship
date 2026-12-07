import type { JSX, ReactNode } from 'react'
import { cn } from './cn.ts'

/**
 * The three parts a settings pane is made of. They hold the shape only: which rows exist, what they
 * are called and what the control on the right is stays with the app — every string, including the
 * description under a title, arrives as a prop from the app's own dictionary.
 */

/** One surface holding the app's rows, with a hairline between neighbours. */
export function SettingsGroup({
  children,
  className
}: {
  children: ReactNode
  className?: string
}): JSX.Element {
  return (
    <div
      className={cn(
        'flex flex-col divide-y divide-border overflow-hidden rounded-lg border bg-card text-card-foreground shadow-xs',
        className
      )}
    >
      {children}
    </div>
  )
}

/** One decision: the app's title, the app's sentence under it, and the control the app hands in. */
export function SettingsItem({
  title,
  description,
  testId,
  children,
  className
}: {
  title: string
  /** The app's own sentence under the title; nothing is composed here when it is left out. */
  description?: string
  className?: string
  /** Layout handle on this row, so a suite can name the row without naming its control shape. */
  testId?: string
  children?: ReactNode
}): JSX.Element {
  return (
    <div data-test={testId} className={cn('flex items-center gap-4 px-4 py-3', className)}>
      <div className="min-w-0 flex-1">
        <div className="text-sm leading-5 font-medium">{title}</div>
        {description && <div className="mt-1 text-xs leading-4 text-muted-foreground">{description}</div>}
      </div>
      {/* One column for every control: a short option and a long one end at the same edge. */}
      {children && <div className="flex w-40 shrink-0 items-center justify-end gap-2">{children}</div>}
    </div>
  )
}

/** A read-only line inside a group: the string the app passed, nothing around it. */
export function SettingsMeta({
  children,
  testId,
  className
}: {
  children: string
  testId?: string
  className?: string
}): JSX.Element {
  return (
    <div data-test={testId} className={cn('px-4 py-3 text-xs leading-4 text-muted-foreground', className)}>
      {children}
    </div>
  )
}
