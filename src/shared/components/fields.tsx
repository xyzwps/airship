import { cn } from './cn.ts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.tsx'

export type SelectOption = {
  value: string
  /** Display text, owned by the app's dictionary. */
  label: string
  disabled?: boolean
}

/**
 * The app-facing shape of a dropdown: one element per picker instead of the Radix parts, and it
 * carries the two hooks the shared test harness reads (an accessible name on the trigger,
 * `data-value` on every option).
 */
export function SelectField({
  value,
  options,
  onChange,
  label,
  testId,
  size = 'default',
  className
}: {
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  label: string
  testId?: string
  size?: 'sm' | 'default'
  className?: string
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={label}
        title={label}
        data-test={testId}
        data-field="select"
        data-value={value}
        size={size}
        className={cn('w-full', className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value} data-value={option.value} disabled={option.disabled}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
