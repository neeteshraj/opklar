// The session replay script for customers' own pages: one self-contained file, dist/oriel-replay.js, served by
// the query API at /console/oriel-replay.js beside the console.
import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: true,
    lib: { entry: 'src/sdk/replay.ts', name: 'OrielReplay', formats: ['iife'], fileName: () => 'oriel-replay.js' },
  },
})
