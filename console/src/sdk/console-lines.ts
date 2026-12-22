export type Level = 'error' | 'warn' | 'info' | 'log'

/** Which console calls to record: warnings and errors by default; none on a page whose text is all masked. */
export function consoleLevelsOf(setting: string | undefined, maskText: boolean): Level[] {
  const value = setting || (maskText ? 'false' : 'errors')
  if (value === 'all') return ['error', 'warn', 'info', 'log']
  return value === 'errors' ? ['error', 'warn'] : []
}

/** Console arguments as one line of text, as a console prints them, cut to a sensible length. */
export function printable(args: unknown[]) {
  return args
    .map((a) => {
      if (typeof a === 'string') return a
      if (a instanceof Error) return `${a.name}: ${a.message}`
      try {
        return JSON.stringify(a) ?? String(a)
      } catch {
        return String(a)
      }
    })
    .join(' ')
    .slice(0, 1000)
}
