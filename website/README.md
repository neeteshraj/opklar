# Opklar website

The public site: home, features, sources, self-host, FAQ, privacy policy and terms. Next.js (App Router); every page is prerendered static.

```sh
npm install
npm run dev     # http://localhost:3000
npm run build
```

**Deploy on Vercel.** Import the repository and set **Root Directory** to `website`. Nothing else is needed: no environment variables, no database. Set `SITE_URL` (for example `https://opklar.com`) if the share-image links should use a custom domain before Vercel knows it.

The site loads nothing from other origins and sets no cookies; `next.config.ts` sends a strict Content-Security-Policy. Keep it that way, because the privacy policy says so.
