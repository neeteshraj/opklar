// Opklar web vitals, for your own web pages, without session replay: built to /console/oriel-vitals.js.
//
//   <script src="https://oriel.example.com/console/oriel-vitals.js"
//           data-key="<ingest key>" data-endpoint="https://ingest.oriel.example.com" defer></script>
import { identity } from './identity.ts'
import { startVitals } from './vitals.ts'

const script = document.currentScript as HTMLScriptElement | null
const key = script?.dataset.key ?? ''
const endpoint = (script?.dataset.endpoint ?? '').replace(/\/$/, '')
const who = identity(sessionStorage, localStorage, () => `a_${Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, '0')).join('')}`)
let relabel: (() => void) | undefined
;(window as unknown as { oriel?: object }).oriel = {
  ...((window as unknown as { oriel?: object }).oriel ?? {}),
  vitals: {
    identify(id: string) {
      let told = true
      if (who.identify(id, (t) => (told = t)) && !told) relabel?.()
    },
  },
}
if (key && endpoint) relabel = startVitals({ key, endpoint, who })
else console.warn('oriel-vitals: set data-key and data-endpoint on the script tag')
