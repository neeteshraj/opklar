import { cn } from 'cn'
import { DropdownMenu as Primitive } from 'radix-ui'
import { CheckIcon } from '@/components/icons'
import { FLOATING } from './popover'

/** A row of a menu; the one the pointer or the keyboard is on is grey. */
export const MENU_ITEM =
  "relative flex min-h-8 cursor-default items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm outline-none select-none focus:bg-foreground/7 data-highlighted:bg-foreground/7 data-disabled:pointer-events-none data-disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&>svg:not([class*='text-'])]:text-muted-foreground"

const DropdownMenu = (props: React.ComponentProps<typeof Primitive.Root>) => <Primitive.Root data-slot="dropdown-menu" {...props} />
const DropdownMenuTrigger = (props: React.ComponentProps<typeof Primitive.Trigger>) => <Primitive.Trigger data-slot="dropdown-menu-trigger" {...props} />

function DropdownMenuContent({ className, align = 'start', sideOffset = 6, ...props }: React.ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        align={align}
        collisionPadding={8}
        className={cn(FLOATING, 'scrollbar-thin max-h-(--radix-dropdown-menu-content-available-height) min-w-40 origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto p-1.5', className)}
        {...props}
      />
    </Primitive.Portal>
  )
}

function DropdownMenuItem({ className, variant = 'default', ...props }: React.ComponentProps<typeof Primitive.Item> & { variant?: 'default' | 'destructive' }) {
  return <Primitive.Item data-slot="dropdown-menu-item" className={cn(MENU_ITEM, variant === 'destructive' && 'text-error focus:bg-red-soft data-highlighted:bg-red-soft [&>svg]:text-error!', className)} {...props} />
}

function DropdownMenuCheckboxItem({ className, children, ...props }: React.ComponentProps<typeof Primitive.CheckboxItem>) {
  return (
    <Primitive.CheckboxItem data-slot="dropdown-menu-checkbox-item" className={cn(MENU_ITEM, 'pr-9', className)} {...props}>
      {children}
      <Primitive.ItemIndicator className="absolute right-2.5"><CheckIcon /></Primitive.ItemIndicator>
    </Primitive.CheckboxItem>
  )
}

const DropdownMenuLabel = ({ className, ...props }: React.ComponentProps<typeof Primitive.Label>) => <Primitive.Label data-slot="dropdown-menu-label" className={cn('px-2.5 pt-1.5 pb-1 text-xs text-muted-foreground', className)} {...props} />
const DropdownMenuSeparator = ({ className, ...props }: React.ComponentProps<typeof Primitive.Separator>) => <Primitive.Separator data-slot="dropdown-menu-separator" className={cn('mx-2.5 my-1.5 h-px bg-foreground/10', className)} {...props} />

export { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger }
