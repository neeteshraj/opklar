import { cn } from 'cn'
import { FIELD } from './input'

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return <textarea data-slot="textarea" className={cn(FIELD, 'flex field-sizing-content min-h-18 w-full px-3 py-2', className)} {...props} />
}

export { Textarea }
