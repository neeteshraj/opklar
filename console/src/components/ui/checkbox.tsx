import { cn } from 'cn'
import { Checkbox as CheckboxPrimitive } from 'radix-ui'
import { CheckIcon } from '@/components/icons'

function Checkbox({ className, ...props }: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      // Its own area is larger than what one sees of it.
      className={cn('relative flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border border-input bg-background transition-colors after:absolute after:-inset-2 hover:border-faint disabled:cursor-not-allowed disabled:opacity-45 aria-invalid:border-red data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground', className)}
      {...props}
    >
      <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="grid place-content-center text-current">
        <CheckIcon className="size-3.5" strokeWidth={24} stroke="currentColor" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
