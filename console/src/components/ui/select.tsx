import { cn } from 'cn'
import { Select as Primitive } from 'radix-ui'
import { CheckIcon, ChevronsUpDown } from '@/components/icons'
import { MENU_ITEM } from './dropdown-menu'
import { FIELD } from './input'
import { FLOATING } from './popover'

const Select = (props: React.ComponentProps<typeof Primitive.Root>) => <Primitive.Root data-slot="select" {...props} />
const SelectGroup = (props: React.ComponentProps<typeof Primitive.Group>) => <Primitive.Group data-slot="select-group" {...props} />
const SelectValue = (props: React.ComponentProps<typeof Primitive.Value>) => <Primitive.Value data-slot="select-value" {...props} />

function SelectTrigger({ className, children, ...props }: React.ComponentProps<typeof Primitive.Trigger>) {
  return (
    <Primitive.Trigger
      data-slot="select-trigger"
      className={cn(FIELD, 'flex h-9 w-fit min-w-0 items-center justify-between gap-2 pr-2 pl-3 whitespace-nowrap select-none data-placeholder:text-faint *:data-[slot=select-value]:truncate', className)}
      {...props}
    >
      {children}
      <Primitive.Icon asChild><ChevronsUpDown className="size-3.5 text-muted-foreground" /></Primitive.Icon>
    </Primitive.Trigger>
  )
}

function SelectContent({ className, children, ...props }: React.ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        data-slot="select-content"
        position="popper"
        sideOffset={6}
        collisionPadding={8}
        className={cn(FLOATING, 'max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) origin-(--radix-select-content-transform-origin) overflow-hidden', className)}
        {...props}
      >
        <Primitive.Viewport className="scrollbar-thin max-h-80 p-1.5">{children}</Primitive.Viewport>
      </Primitive.Content>
    </Primitive.Portal>
  )
}

const SelectLabel = ({ className, ...props }: React.ComponentProps<typeof Primitive.Label>) => <Primitive.Label data-slot="select-label" className={cn('px-2.5 pt-1.5 pb-1 text-xs text-muted-foreground', className)} {...props} />

function SelectItem({ className, children, ...props }: React.ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item data-slot="select-item" className={cn(MENU_ITEM, 'w-full pr-9', className)} {...props}>
      <Primitive.ItemText>{children}</Primitive.ItemText>
      <Primitive.ItemIndicator className="absolute right-2.5"><CheckIcon /></Primitive.ItemIndicator>
    </Primitive.Item>
  )
}

export { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue }
