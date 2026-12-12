# syntax=docker/dockerfile:1
# Build context: repository root (npm workspaces).

FROM node:20-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
# Retries + a BuildKit cache for npm downloads: registry timeouts must not fail a build.
RUN --mount=type=cache,target=/root/.npm \
    for i in 1 2 3; do npm ci --omit=dev --workspace @faultline/api --no-audit --no-fund --fetch-retries 5 --fetch-retry-mintimeout 20000 --fetch-retry-maxtimeout 120000 --fetch-timeout 300000 && break; \
      [ "$i" = 3 ] && exit 1; echo "npm ci failed, retry $i"; sleep 10; done

FROM node:20-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Files stay root-owned so the non-root runtime user cannot modify the app.
COPY --from=deps /app /app
COPY packages/shared/src packages/shared/src
COPY apps/api/src apps/api/src
COPY apps/api/scripts apps/api/scripts
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/api/src/server.js"]
