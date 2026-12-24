# The console: a Vite build, done here so the runtime image carries only its files.
FROM node:24-trixie-slim AS console
WORKDIR /console
COPY console/package.json console/package-lock.json ./
RUN npm ci
COPY console ./
# The cluster collector the console's Kubernetes setup guide applies, served with the console. Commands copied when
# Opklar was called Oriel fetch the second address, and fill in the names of then.
COPY examples/kubernetes/collector.yaml ./public/setup/kubernetes.yaml
RUN sed -e 's/OPKLAR/ORIEL/g' -e 's/opklar/oriel/g' public/setup/kubernetes.yaml > public/setup/kubernetes-collector.yaml
RUN npm run build

# The services: TypeScript compiled to dist/ (the query API's decorators need compiling).
FROM node:24-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json tsconfig.build.json ./
RUN npm ci
COPY services ./services
RUN npm run build

FROM node:24-trixie-slim
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
# Stack traces point at the TypeScript lines, through the source maps the build writes.
ENV NODE_OPTIONS=--enable-source-maps
COPY package.json package-lock.json ./
# tar only unpacks the Kafka client's native binary during this step, and tar 7 has unpatched
# advisories, so it does not ship. npm (which bundles its own copy) is not needed at runtime either.
RUN npm ci --omit=dev && rm -rf node_modules/tar node_modules/@mapbox ~/.npm /usr/local/lib/node_modules/npm
COPY contracts ./contracts
COPY --from=build /app/dist ./dist
COPY --from=console /console/dist ./console/dist
USER node
# Each compose service and chart workload picks its own main.js.
CMD ["node", "dist/services/ingestion-api/main.js"]
