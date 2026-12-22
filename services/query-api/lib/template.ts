// Templates in checks: {{name}} for values taken by earlier steps (and secret.<name>), fresh {{$uuid}} and
// {{$timestamp}}. Shared by API steps and browser journeys.
import { randomUUID } from 'node:crypto'

/** {{name}} from earlier steps; {{$uuid}} and {{$timestamp}} made fresh. Unknown names are left as they are. */
export function fill(template: string, vars: Record<string, string>) {
  return template.replace(/\{\{\s*([$\w.-]+)\s*\}\}/g, (whole, name: string) => {
    if (name === '$uuid') return randomUUID()
    if (name === '$timestamp') return String(Math.floor(Date.now() / 1000))
    return vars[name] ?? whole
  })
}
