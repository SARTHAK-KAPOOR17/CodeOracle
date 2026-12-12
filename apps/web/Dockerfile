# syntax=docker/dockerfile:1
# Development image for the Vite dev server. Production web is built and deployed to Cloudflare Pages.
# Build context: repository root (npm workspaces).

FROM node:20-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
# Retries + a BuildKit cache for npm downloads: registry timeouts must not fail a build.
RUN --mount=type=cache,target=/root/.npm \
    for i in 1 2 3; do npm ci --workspace @faultline/web --no-audit --no-fund --fetch-retries 5 --fetch-retry-mintimeout 20000 --fetch-retry-maxtimeout 120000 --fetch-timeout 300000 && break; \
      [ "$i" = 3 ] && exit 1; echo "npm ci failed, retry $i"; sleep 10; done && chown -R node:node /app
COPY --chown=node:node apps/web apps/web
USER node
EXPOSE 5173
CMD ["npm", "run", "dev", "-w", "@faultline/web", "--", "--host", "0.0.0.0"]
