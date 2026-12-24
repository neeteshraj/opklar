import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from 'cn'
import { Slot } from 'radix-ui'

/** A button is a pill: ink for the one thing to do, grey for the rest. */
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full font-medium whitespace-nowrap transition-[background-color,color,scale] duration-150 select-none active:not-aria-[haspopup]:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary-hover',
        outline: 'bg-fill text-foreground hover:bg-fill-hover aria-expanded:bg-fill-hover',
        secondary: 'bg-fill text-foreground hover:bg-fill-hover aria-expanded:bg-fill-hover',
        ghost: 'text-foreground hover:bg-fill aria-expanded:bg-fill',
        destructive: 'bg-red-soft text-error hover:bg-[color-mix(in_oklab,var(--red-soft),var(--red)_16%)]',
        link: 'h-auto! px-0! text-foreground underline decoration-faint underline-offset-3 hover:decoration-current',
      },
      size: {
        default: 'h-9 px-4 text-base',
        xs: 'h-7 px-2.5 text-xs',
        sm: 'h-8 px-3.5 text-sm',
        lg: 'h-11 px-5.5 text-lg',
        icon: 'size-9',
        'icon-xs': "size-6 [&_svg:not([class*='size-'])]:size-3.5",
        'icon-sm': 'size-8',
        'icon-lg': 'size-11',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)

function Button({ className, variant = 'default', size = 'default', asChild = false, ...props }: React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'button'
  return <Comp data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />
}

export { Button, buttonVariants }
