import { cn } from 'cn'
import { Command as Primitive } from 'cmdk'
import { SearchIcon } from '@/components/icons'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

const Command = ({ className, ...props }: React.ComponentProps<typeof Primitive>) => <Primitive data-slot="command" className={cn('flex size-full flex-col overflow-hidden', className)} {...props} />

/** The search that jumps anywhere: one field, and what it finds. */
function CommandDialog({ title, description, children, className, ...props }: React.ComponentProps<typeof Dialog> & { title: string; description: string; className?: string }) {
  return (
    <Dialog {...props}>
      <DialogContent showCloseButton={false} className={cn('top-[14vh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-[620px]', className)}>
        {/* Inside the content: outside it, the hidden title stays in the page while the dialog is closed. */}
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        {/* cmdk's parts need a Command root to hold their state. */}
        <Command>{children}</Command>
      </DialogContent>
    </Dialog>
  )
}

const CommandInput = ({ className, ...props }: React.ComponentProps<typeof Primitive.Input>) => (
  <div data-slot="command-input-wrapper" className="flex items-center gap-3 border-b px-5">
    <SearchIcon className="size-[18px] text-faint" />
    <Primitive.Input data-slot="command-input" className={cn('h-14 w-full bg-transparent text-lg outline-none! placeholder:text-faint', className)} {...props} />
  </div>
)

const CommandList = ({ className, ...props }: React.ComponentProps<typeof Primitive.List>) => <Primitive.List data-slot="command-list" className={cn('scrollbar-thin max-h-80 scroll-py-2 overflow-x-hidden overflow-y-auto p-2', className)} {...props} />
const CommandEmpty = ({ className, ...props }: React.ComponentProps<typeof Primitive.Empty>) => <Primitive.Empty data-slot="command-empty" className={cn('py-10 text-center text-base text-muted-foreground', className)} {...props} />

const CommandGroup = ({ className, ...props }: React.ComponentProps<typeof Primitive.Group>) => (
  <Primitive.Group data-slot="command-group" className={cn('overflow-hidden **:[[cmdk-group-heading]]:px-3 **:[[cmdk-group-heading]]:pt-3 **:[[cmdk-group-heading]]:pb-1.5 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:text-muted-foreground', className)} {...props} />
)

const CommandItem = ({ className, ...props }: React.ComponentProps<typeof Primitive.Item>) => (
  <Primitive.Item
    data-slot="command-item"
    className={cn("relative flex min-h-9 cursor-default items-center gap-3 rounded-lg px-3 py-1.5 text-base select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-45 data-[selected=true]:bg-foreground/7 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[17px] [&>svg]:text-muted-foreground", className)}
    {...props}
  />
)

const CommandShortcut = ({ className, ...props }: React.ComponentProps<'span'>) => <span data-slot="command-shortcut" className={cn('ml-auto text-sm text-muted-foreground', className)} {...props} />

export { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut }
