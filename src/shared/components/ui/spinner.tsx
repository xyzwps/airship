import * as React from 'react'
import { cn } from '../cn.ts'
import { Loader2Icon } from "lucide-react"

/**
 * Same glyph as shadcn's spinner; the accessible name is a prop because this library owns no wording.
 */
function Spinner({ label, className, ...props }: React.ComponentProps<"svg"> & { label: string }) {
  return (
    <Loader2Icon
      role="status"
      aria-label={label}
      data-field="spinner"
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  )
}

export { Spinner }
