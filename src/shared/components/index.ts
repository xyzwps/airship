/**
 * @airship/components - base UI parts shared by the airship apps.
 *
 * Vendored shadcn/ui sources (new-york-v4) over Radix primitives, styled through Tailwind
 * utilities whose color tokens are mapped onto the palette the SDK already ships
 * (./styles.css). Nothing here owns wording: every visible or accessible string arrives as a prop,
 * and the package imports neither @airship/sdk nor @airship/runtime.
 *
 * Apps reach for these before writing a control themselves — see AGENTS.md「写界面的规矩」.
 * The raw parts (Select*, Dialog*, Tabs*, …) stay exported for the shapes the thin wrappers
 * in ./fields.tsx do not cover.
 */

// The stylesheet travels with the module, the way the SDK host loads its own (src/sdk/ui/host.tsx):
// an app that uses a component never has to remember a second import.
import './styles.css'

export { cn } from './cn.ts'
export {
  CheckboxField,
  RadioGroupField,
  SelectField,
  SwitchField,
  ToggleGroupField,
  type ChoiceOption,
  type SelectOption
} from './fields.tsx'
export { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui/accordion.tsx'
export { Badge, badgeVariants } from './ui/badge.tsx'
export { Button, buttonVariants } from './ui/button.tsx'
export { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from './ui/card.tsx'
export { Checkbox } from './ui/checkbox.tsx'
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
export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from './ui/dropdown-menu.tsx'
export { Input } from './ui/input.tsx'
export { Label } from './ui/label.tsx'
export { Progress } from './ui/progress.tsx'
export { RadioGroup, RadioGroupItem } from './ui/radio-group.tsx'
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
export { Separator } from './ui/separator.tsx'
export { SettingsGroup, SettingsItem, SettingsMeta } from './settings.tsx'
export { Spinner } from './ui/spinner.tsx'
export { Switch } from './ui/switch.tsx'
export { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs.tsx'
export { Textarea } from './ui/textarea.tsx'
export { Toggle } from './ui/toggle.tsx'
export { ToggleGroup, ToggleGroupItem } from './ui/toggle-group.tsx'
export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './ui/tooltip.tsx'
