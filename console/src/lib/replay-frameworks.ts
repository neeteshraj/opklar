// How to add session replay in each frontend framework: the files to add, ready to paste. The setup guide and the
// website's docs both show these. The website builds on its own, so it has a copy; a test keeps the two the same.

export type ReplayTarget = { console: string; ingest: string; key: string }
export type Framework = {
  id: string
  label: string
  note: string
  files: (t: ReplayTarget) => { file: string; code: string }[]
}

const env = (file: string, prefix: string) => (t: ReplayTarget) => ({
  file,
  code: `${prefix}ORIEL_URL=${t.console}
${prefix}ORIEL_INGEST_URL=${t.ingest}
${prefix}ORIEL_KEY=${t.key}
${prefix}ORIEL_MASKING=fields`,
})

/** The part every bundled app shares: it works in the browser only, and does nothing when only imported. */
const LOADER = `type Settings = { url?: string; ingest?: string; key?: string; masking?: string }

declare global {
  interface Window {
    oriel?: { replay?: { identify: (userId: string) => void; stop: () => void } }
  }
}

let user: string | undefined

/** Loads session replay, once. Without an address and a key it does nothing. */
export function startOriel({ url, ingest, key, masking }: Settings) {
  if (!url || !ingest || !key || document.getElementById('oriel-replay')) return
  const script = document.createElement('script')
  script.id = 'oriel-replay'
  script.src = \`\${url}/console/oriel-replay.js\`
  script.dataset.key = key
  script.dataset.endpoint = ingest
  if (masking) script.dataset.masking = masking
  script.onload = () => {
    if (user !== undefined) window.oriel?.replay?.identify(user)
  }
  document.head.append(script)
}

/** Who is signed in, or null for nobody. Call it whenever that changes, even before the script has loaded. */
export function identifyUser(id: string | null) {
  user = id ?? ''
  window.oriel?.replay?.identify(user)
}`

const REACT = `import { useEffect } from 'react'
import { identifyUser, startOriel } from './oriel'

/** \`userId\`: undefined until you know who it is, null when nobody is signed in. */
export function Oriel({ userId }: { userId?: string | null }) {
  useEffect(() => {
    startOriel({
      url: import.meta.env.VITE_ORIEL_URL,
      ingest: import.meta.env.VITE_ORIEL_INGEST_URL,
      key: import.meta.env.VITE_ORIEL_KEY,
      masking: import.meta.env.VITE_ORIEL_MASKING,
    })
  }, [])
  useEffect(() => {
    if (userId !== undefined) identifyUser(userId)
  }, [userId])
  return null
}`

const BUILD_TIME = 'The values are written into the pages when you build, so changing one means building again.'

export const FRAMEWORKS: Framework[] = [
  {
    id: 'nextjs',
    label: 'Next.js',
    note: `Render <Oriel userId={user?.id ?? null} /> once in the root layout, from a client component inside your auth provider. ${BUILD_TIME}`,
    files: (t) => [
      env('.env.production', 'NEXT_PUBLIC_')(t),
      {
        file: 'app/oriel.tsx',
        code: `'use client'

import Script from 'next/script'
import { useEffect, useState } from 'react'

declare global {
  interface Window {
    oriel?: { replay?: { identify: (userId: string) => void; stop: () => void } }
  }
}

const url = process.env.NEXT_PUBLIC_ORIEL_URL
const ingest = process.env.NEXT_PUBLIC_ORIEL_INGEST_URL
const key = process.env.NEXT_PUBLIC_ORIEL_KEY

/** \`userId\`: undefined until you know who it is, null when nobody is signed in. */
export function Oriel({ userId }: { userId?: string | null }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (ready && userId !== undefined) window.oriel?.replay?.identify(userId ?? '')
  }, [ready, userId])

  if (!url || !ingest || !key) return null
  return (
    <Script
      src={\`\${url}/console/oriel-replay.js\`}
      data-key={key}
      data-endpoint={ingest}
      data-masking={process.env.NEXT_PUBLIC_ORIEL_MASKING}
      strategy="afterInteractive"
      onReady={() => setReady(true)}
    />
  )
}`,
      },
    ],
  },
  {
    id: 'react',
    label: 'React',
    note: `For React with Vite. Render <Oriel userId={user?.id ?? null} /> once, near the top of your app and inside your auth provider. ${BUILD_TIME}`,
    files: (t) => [env('.env.production', 'VITE_')(t), { file: 'src/oriel.ts', code: LOADER }, { file: 'src/OrielReplay.tsx', code: REACT }],
  },
  {
    id: 'react-router',
    label: 'React Router, Remix',
    note: `For React Router in framework mode, and Remix on Vite. Render <Oriel userId={user?.id ?? null} /> once in app/root.tsx, beside <Outlet />. It runs in the browser only, so server rendering is not affected. ${BUILD_TIME}`,
    files: (t) => [env('.env.production', 'VITE_')(t), { file: 'app/oriel.ts', code: LOADER }, { file: 'app/OrielReplay.tsx', code: REACT }],
  },
  {
    id: 'vue',
    label: 'Vue',
    note: `For Vue 3 with Vite. Put the watch where your app knows who is signed in. ${BUILD_TIME}`,
    files: (t) => [
      env('.env.production', 'VITE_')(t),
      { file: 'src/oriel.ts', code: LOADER },
      {
        file: 'src/main.ts',
        code: `import { createApp } from 'vue'
import App from './App.vue'
import { startOriel } from './oriel'

startOriel({
  url: import.meta.env.VITE_ORIEL_URL,
  ingest: import.meta.env.VITE_ORIEL_INGEST_URL,
  key: import.meta.env.VITE_ORIEL_KEY,
  masking: import.meta.env.VITE_ORIEL_MASKING,
})

createApp(App).mount('#app')`,
      },
      {
        file: 'src/App.vue',
        code: `<script setup lang="ts">
import { watch } from 'vue'
import { user } from './auth'
import { identifyUser } from './oriel'

watch(() => user.value?.id, (id) => identifyUser(id ?? null), { immediate: true })
</script>`,
      },
    ],
  },
  {
    id: 'nuxt',
    label: 'Nuxt',
    note: 'For Nuxt 4 (in Nuxt 3, without the app/ folder). These values are read when the server starts, so one build can record on staging and not in production; a site made with nuxt generate has them fixed when it is built.',
    files: (t) => [
      env('.env', 'NUXT_PUBLIC_')(t),
      {
        file: 'nuxt.config.ts',
        code: `export default defineNuxtConfig({
  runtimeConfig: {
    // Filled from NUXT_PUBLIC_ORIEL_URL and the rest.
    public: { orielUrl: '', orielIngestUrl: '', orielKey: '', orielMasking: '' },
  },
})`,
      },
      { file: 'app/utils/oriel.ts', code: LOADER },
      {
        file: 'app/plugins/oriel.client.ts',
        code: `export default defineNuxtPlugin(() => {
  const { orielUrl, orielIngestUrl, orielKey, orielMasking } = useRuntimeConfig().public
  startOriel({ url: orielUrl, ingest: orielIngestUrl, key: orielKey, masking: orielMasking })

  // Your own composable for who is signed in.
  const user = useUser()
  watch(() => user.value?.id, (id) => identifyUser(id ?? null), { immediate: true })
})`,
      },
    ],
  },
  {
    id: 'angular',
    label: 'Angular',
    note: 'For Angular 19 and later. Angular has no environment variables in the browser: keep the settings in src/environments (ng generate environments makes the files, one for each configuration), and leave the key empty where you do not want recordings.',
    files: (t) => [
      {
        file: 'src/environments/environment.ts',
        code: `export const environment = {
  oriel: {
    url: '${t.console}',
    ingest: '${t.ingest}',
    key: '${t.key}',
    masking: 'fields',
  },
}`,
      },
      { file: 'src/app/oriel.ts', code: LOADER },
      {
        file: 'src/app/app.config.ts',
        code: `import { type ApplicationConfig, effect, inject, provideAppInitializer } from '@angular/core'
import { environment } from '../environments/environment'
import { Auth } from './auth'
import { identifyUser, startOriel } from './oriel'

export const appConfig: ApplicationConfig = {
  providers: [
    provideAppInitializer(() => {
      // Your own service, with who is signed in as a signal.
      const auth = inject(Auth)
      startOriel(environment.oriel)
      effect(() => identifyUser(auth.user()?.id ?? null))
    }),
  ],
}`,
      },
    ],
  },
  {
    id: 'sveltekit',
    label: 'SvelteKit',
    note: `For SvelteKit with Svelte 5. Without SvelteKit, put the same script in App.svelte. ${BUILD_TIME}`,
    files: (t) => [
      env('.env.production', 'VITE_')(t),
      { file: 'src/lib/oriel.ts', code: LOADER },
      {
        file: 'src/routes/+layout.svelte',
        code: `<script lang="ts">
  import { onMount } from 'svelte'
  import { identifyUser, startOriel } from '../lib/oriel'

  // user: from your own +layout.server.ts.
  let { data, children } = $props()

  onMount(() =>
    startOriel({
      url: import.meta.env.VITE_ORIEL_URL,
      ingest: import.meta.env.VITE_ORIEL_INGEST_URL,
      key: import.meta.env.VITE_ORIEL_KEY,
      masking: import.meta.env.VITE_ORIEL_MASKING,
    }),
  )
  $effect(() => identifyUser(data.user?.id ?? null))
</script>

{@render children()}`,
      },
    ],
  },
  {
    id: 'solid',
    label: 'Solid',
    note: `For Solid 1 with Vite. In Solid 2, render comes from @solidjs/web, and the effect is createEffect(() => user()?.id ?? null, (id) => { identifyUser(id) }). ${BUILD_TIME}`,
    files: (t) => [
      env('.env.production', 'VITE_')(t),
      { file: 'src/oriel.ts', code: LOADER },
      {
        file: 'src/index.tsx',
        code: `import { render } from 'solid-js/web'
import App from './App'
import { startOriel } from './oriel'

startOriel({
  url: import.meta.env.VITE_ORIEL_URL,
  ingest: import.meta.env.VITE_ORIEL_INGEST_URL,
  key: import.meta.env.VITE_ORIEL_KEY,
  masking: import.meta.env.VITE_ORIEL_MASKING,
})

render(() => <App />, document.getElementById('root')!)`,
      },
      {
        file: 'src/App.tsx',
        code: `import { createEffect } from 'solid-js'
import { user } from './auth'
import { identifyUser } from './oriel'

export default function App() {
  createEffect(() => identifyUser(user()?.id ?? null))
  return <main>Your app</main>
}`,
      },
    ],
  },
  {
    id: 'astro',
    label: 'Astro',
    note: `Render <Oriel userId={…} /> in the <head> of your layout. is:inline keeps the tag as it is, which the script needs to read its settings. ${BUILD_TIME}`,
    files: (t) => [
      env('.env', 'PUBLIC_')(t),
      {
        file: 'src/components/Oriel.astro',
        code: `---
const { PUBLIC_ORIEL_URL: url, PUBLIC_ORIEL_INGEST_URL: ingest, PUBLIC_ORIEL_KEY: key, PUBLIC_ORIEL_MASKING: masking } = import.meta.env
const { userId = null } = Astro.props
---
{url && ingest && key && (
  <>
    <script is:inline src={\`\${url}/console/oriel-replay.js\`} data-key={key} data-endpoint={ingest} data-masking={masking} defer></script>
    <script is:inline define:vars={{ userId }}>
      addEventListener('DOMContentLoaded', () => window.oriel?.replay?.identify(userId ?? ''))
    </script>
  </>
)}`,
      },
    ],
  },
  {
    id: 'html',
    label: 'HTML, any server',
    note: 'For plain pages, and for Rails, Django, Laravel, WordPress and others: put this in the <head> of the layout every page uses, and let the server write the id of whoever is signed in (escaped as your templates do), or leave it empty.',
    files: (t) => [
      {
        file: 'layout.html',
        code: `<script src="${t.console}/console/oriel-replay.js"
        data-key="${t.key}"
        data-endpoint="${t.ingest}"
        data-masking="fields" defer></script>
<meta name="oriel-user" content="">
<script>
  addEventListener('DOMContentLoaded', () => {
    window.oriel?.replay?.identify(document.querySelector('meta[name=oriel-user]').content)
  })
</script>`,
      },
    ],
  },
]
