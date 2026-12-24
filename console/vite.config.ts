import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// Served by the query API at /console/. In development, API calls go to OPKLAR_API (default: a local stack),
// such as a staging server; the proxy presents them as coming from that server's own console.
const api = process.env.OPKLAR_API ?? process.env.ORIEL_API ?? 'http://localhost:8081'

export default defineConfig({
  base: '/console/',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    proxy: {
      '/v1': { target: api, changeOrigin: true, configure: (proxy) => proxy.on('proxyReq', (req) => req.setHeader('origin', new URL(api).origin)) },
      // Public status pages are served by the query API too.
      '/status': { target: api, changeOrigin: true },
    },
  },
  // Fonts stay files: the query API's Content-Security-Policy allows fonts from 'self', not data: URIs.
  build: { outDir: 'dist', sourcemap: true, chunkSizeWarningLimit: 1200, assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined) },
})
