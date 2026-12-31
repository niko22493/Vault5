# syntax=docker/dockerfile:1
# Se construye desde la raíz del repositorio: docker build -f apps/backend/Dockerfile .

# Las dependencias son solo JavaScript, así que se preparan una vez para todas las arquitecturas.
FROM --platform=$BUILDPLATFORM node:26-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/ps5-react-web/package.json packages/ps5-react-web/
COPY apps/backend/package.json apps/backend/
COPY apps/preview/package.json apps/preview/
COPY apps/ps5-store/package.json apps/ps5-store/

FROM manifests AS build
RUN npm ci --ignore-scripts --no-audit --no-fund --workspace @vault5/backend --include-workspace-root
COPY packages/contracts packages/contracts
COPY apps/backend apps/backend
RUN npm run build --workspace @vault5/backend

FROM manifests AS dependencies
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund --workspace @vault5/backend

FROM node:26-slim
ENV NODE_ENV=production VAULT5_DATA_DIR=/data VAULT5_LIBRARY_DIR=/library
WORKDIR /app
COPY --from=dependencies /app/node_modules node_modules
COPY LICENSE ./
COPY apps/backend/package.json apps/backend/
COPY apps/backend/panel apps/backend/panel
COPY --from=build /app/apps/backend/dist apps/backend/dist
# Los volúmenes con nombre heredan este propietario al crearse.
RUN mkdir -p /data /library && chown node:node /data /library
USER node
VOLUME /data
EXPOSE 8787/tcp 8787/udp
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 8787}/api/v1/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "apps/backend/dist/main.js"]
