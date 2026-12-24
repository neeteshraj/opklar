// The scripts for customers' own pages, each one self-contained file in dist/, served by the query API beside
// the console: opklar-replay.js (session replay, with web vitals) and opklar-vitals.js (web vitals alone).
// Library builds take one entry at a time: SDK=vitals builds the second.
import { defineConfig } from 'vite'

const sdk = process.env.SDK === 'vitals' ? { entry: 'src/sdk/vitals-entry.ts', name: 'OpklarVitals', file: 'opklar-vitals.js' } : { entry: 'src/sdk/replay.ts', name: 'OpklarReplay', file: 'opklar-replay.js' }

export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: true,
    lib: { entry: sdk.entry, name: sdk.name, formats: ['iife'], fileName: () => sdk.file },
  },
})
