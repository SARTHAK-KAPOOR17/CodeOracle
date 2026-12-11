# syntax=docker/dockerfile:1
# Build context: repository root (npm workspaces).

FROM node:20-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --omit=dev --workspace @faultline/worker --no-audit --no-fund

FROM node:20-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app /app
COPY packages/shared/src packages/shared/src
COPY apps/worker/src apps/worker/src
USER node
CMD ["node", "apps/worker/src/index.js"]
