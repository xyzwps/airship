import { useId, type JSX } from 'react'
import { cn } from './cn.ts'
import { Checkbox } from './ui/checkbox.tsx'
import { Label } from './ui/label.tsx'
import { RadioGroup, RadioGroupItem } from './ui/radio-group.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.tsx'
import { Switch } from './ui/switch.tsx'
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group.tsx'

export type SelectOption = {
  value: string
  /** Display text, owned by the app's dictionary. */
  label: string
  disabled?: boolean
  /** Per-option test hook, so a suite can name one key without naming its control shape. */
  testId?: string
  /** Hover sentence, owned by the app's dictionary; the library never composes one. */
  title?: string
  /** Layout class of this one row, so an app can keep its own chip or grid styling. */
  className?: string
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
          <SelectItem
            key={option.value}
            value={option.value}
            data-value={option.value}
            data-test={option.testId}
            title={option.title}
            className={cn(option.className)}
            disabled={option.disabled}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export type ChoiceOption = SelectOption

/**
 * The on/off parts in the shape an app composes: one line of text that is both what the user reads
 * and what the screen reader says, and the hooks the shared harness reads (`data-test`, an accessible
 * name). The text sits inside a `Label` bound to the control, so clicking the words flips it — the way
 * the native `<label><input></label>` row these replace did.
 */
function useRow(label: string, testId?: string) {
  const id = useId()
  return { id, labelProps: { htmlFor: id }, controlProps: { id, 'data-test': testId, 'aria-label': label } }
}

export function CheckboxField({
  checked,
  onChange,
  label,
  testId,
  title,
  disabled,
  className
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  testId?: string
  /** Hover sentence, owned by the app's dictionary; the library never composes one. */
  title?: string
  disabled?: boolean
  className?: string
}) {
  const row = useRow(label, testId)
  return (
    <Label {...row.labelProps} title={title} className={cn('text-sm font-normal', className)}>
      <Checkbox
        {...row.controlProps}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
      />
      {label}
    </Label>
  )
}

export function SwitchField({
  checked,
  onChange,
  label,
  testId,
  size = 'default',
  disabled,
  className
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  testId?: string
  size?: 'sm' | 'default'
  disabled?: boolean
  className?: string
}) {
  const row = useRow(label, testId)
  return (
    <Label {...row.labelProps} className={cn('text-sm font-normal', className)}>
      <Switch
        {...row.controlProps}
        checked={checked}
        disabled={disabled}
        size={size}
        onCheckedChange={(next) => onChange(next === true)}
      />
      {label}
    </Label>
  )
}

/** One choice out of several, each option's text doubling as its accessible name. */
export function RadioGroupField({
  value,
  onChange,
  options,
  label,
  testId,
  className
}: {
  value: string
  onChange: (value: string) => void
  options: ChoiceOption[]
  label: string
  testId?: string
  className?: string
}) {
  return (
    <RadioGroup
      value={value}
      onValueChange={onChange}
      aria-label={label}
      data-test={testId}
      data-field="radio-group"
      className={cn('flex flex-wrap gap-3', className)}
    >
      {options.map((option) => (
        <RadioRow key={option.value} option={option} />
      ))}
    </RadioGroup>
  )
}

function RadioRow({ option }: { option: ChoiceOption }): JSX.Element {
  const id = useId()
  return (
    <Label htmlFor={id} className={cn('text-sm font-normal', option.className)}>
      <RadioGroupItem
        id={id}
        value={option.value}
        data-value={option.value}
        data-test={option.testId}
        title={option.title}
        disabled={option.disabled}
        aria-label={option.label}
      />
      {option.label}
    </Label>
  )
}

/** The segmented control: one lit key per option, the whole strip named by `label`. */
export function ToggleGroupField({
  value,
  onChange,
  options,
  label,
  testId,
  size = 'default',
  variant = 'outline',
  className
}: {
  value: string
  onChange: (value: string) => void
  options: ChoiceOption[]
  label: string
  testId?: string
  size?: 'sm' | 'default' | 'lg'
  variant?: 'default' | 'outline'
  className?: string
}) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      // Deselecting the lit key is not a choice here: a segmented control always has one on.
      onValueChange={(next) => {
        if (next !== '') onChange(next)
      }}
      aria-label={label}
      data-test={testId}
      data-field="toggle-group"
      size={size}
      variant={variant}
      spacing={0}
      className={className}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          data-value={option.value}
          data-test={option.testId}
          title={option.title}
          className={cn(option.className)}
          disabled={option.disabled}
          aria-label={option.label}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
