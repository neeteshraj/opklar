# Built from examples/, so the gateway can use the TypeScript event client in ../typescript-node.
FROM node:24-slim
WORKDIR /examples/node-server
COPY node-server/package.json .
RUN npm install --omit=dev --no-audit --no-fund
COPY node-server/*.ts .
COPY typescript-node/oriel.ts /examples/typescript-node/oriel.ts
EXPOSE 3000
CMD ["node", "--import", "./instrument.ts", "server.ts"]
