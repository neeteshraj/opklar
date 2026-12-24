import { Toaster as Sonner, type ToasterProps } from 'sonner'
import { useTheme } from '@/lib/theme'

export function Toaster(props: ToasterProps) {
  const { resolved } = useTheme()
  return <Sonner theme={resolved} toastOptions={{ classNames: { toast: 'rounded-xl! border-0! bg-menu! text-base! text-foreground! shadow-near!', description: 'text-muted-foreground!' } }} {...props} />
}
