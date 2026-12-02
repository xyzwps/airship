/**
 * @airship/components - base UI parts shared by the airship apps.
 *
 * Vendored shadcn/ui sources (new-york-v4) over Radix primitives, styled through Tailwind
 * utilities whose color tokens are mapped onto the palette the SDK already ships
 * (./styles.css). Nothing here owns wording: every visible or accessible string arrives as a prop,
 * and the package imports neither @airship/sdk nor @airship/runtime.
 *
 * The raw parts (Select*, Dialog*, Button, Input, Label) stay exported for the cases the thin
 * wrappers below do not cover.
 */

// The stylesheet travels with the module, the way the SDK host loads its own (src/sdk/ui/host.tsx):
// an app that uses a component never has to remember a second import.
import './styles.css'

export { cn } from './cn.ts'
export { Button, buttonVariants } from './ui/button.tsx'
export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger
} from './ui/dialog.tsx'
export { Input } from './ui/input.tsx'
export { Label } from './ui/label.tsx'
export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from './ui/select.tsx'
export { SelectField, type SelectOption } from './fields.tsx'
