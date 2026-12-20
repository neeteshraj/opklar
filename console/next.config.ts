import type { NextConfig } from 'next'

// A static export: the query API serves the files at /console, so there is no Next.js server to run.
const nextConfig: NextConfig = {
  output: 'export',
  basePath: '/console',
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: {
    root: import.meta.dirname,
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'], as: '*.css' },
    },
  },
}

export default nextConfig
