// Oriel web vitals, for your own web pages, without session replay: built to /console/oriel-vitals.js.
//
//   <script src="https://oriel.example.com/console/oriel-vitals.js"
//           data-key="<ingest key>" data-endpoint="https://ingest.oriel.example.com" defer></script>
import { startVitals } from './vitals.ts'

const script = document.currentScript as HTMLScriptElement | null
const key = script?.dataset.key ?? ''
const endpoint = (script?.dataset.endpoint ?? '').replace(/\/$/, '')
const anonymousId = localStorage.getItem('oriel.anonymous_id') ?? `a_${Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, '0')).join('')}`
localStorage.setItem('oriel.anonymous_id', anonymousId)
let userId = sessionStorage.getItem('oriel.replay.user') ?? ''
;(window as unknown as { oriel?: object }).oriel = {
  ...((window as unknown as { oriel?: object }).oriel ?? {}),
  vitals: {
    identify(id: string) {
      userId = String(id).slice(0, 200)
      sessionStorage.setItem('oriel.replay.user', userId)
    },
  },
}
if (key && endpoint) startVitals({ key, endpoint, anonymousId, userId: () => userId })
else console.warn('oriel-vitals: set data-key and data-endpoint on the script tag')
