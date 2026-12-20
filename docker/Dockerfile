# The console: a static Next.js export, built here so the runtime image carries only its files.
FROM node:24-trixie-slim AS console
WORKDIR /console
COPY console/package.json console/package-lock.json ./
RUN npm ci
COPY console ./
RUN npm run build

FROM node:24-trixie-slim
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# tar only unpacks the Kafka client's native binary during this step, and tar 7 has unpatched
# advisories, so it does not ship. npm (which bundles its own copy) is not needed at runtime either.
RUN npm ci --omit=dev && rm -rf node_modules/tar node_modules/@mapbox ~/.npm /usr/local/lib/node_modules/npm
COPY contracts ./contracts
COPY services ./services
COPY --from=console /console/out ./console/out
USER node
# Node runs the TypeScript directly; each compose service picks its own main.ts.
CMD ["node", "services/ingestion-api/main.ts"]
