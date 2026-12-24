import { cn } from 'cn'

/** What a field looks like, whether one types into it or picks from it. */
export const FIELD = 'rounded-lg border border-input bg-background text-base transition-colors placeholder:text-faint hover:border-faint/60 disabled:cursor-not-allowed disabled:bg-fill disabled:opacity-60 aria-invalid:border-red'

function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return <input type={type} data-slot="input" className={cn(FIELD, 'h-9 w-full min-w-0 px-3 file:mr-3 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground', className)} {...props} />
}

export { Input }
