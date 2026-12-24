import { cn } from 'cn'
import { Tabs as TabsPrimitive } from 'radix-ui'
import { CHOICE, TRACK, useChosenInView } from '@/components/kit'

const Tabs = ({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Root>) => <TabsPrimitive.Root data-slot="tabs" className={cn('flex flex-col', className)} {...props} />

const TabsList = ({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) => <TabsPrimitive.List ref={useChosenInView()} data-slot="tabs-list" className={cn(TRACK, className)} {...props} />

const TabsTrigger = ({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) => (
  <TabsPrimitive.Trigger data-slot="tabs-trigger" className={cn(CHOICE, 'data-active:bg-raised data-active:text-foreground data-active:shadow-chosen', className)} {...props} />
)

const TabsContent = ({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Content>) => <TabsPrimitive.Content data-slot="tabs-content" className={cn('outline-none', className)} {...props} />

export { Tabs, TabsContent, TabsList, TabsTrigger }
