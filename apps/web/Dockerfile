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
RUN npm ci --workspace @faultline/web --no-audit --no-fund && chown -R node:node /app
COPY --chown=node:node apps/web apps/web
USER node
EXPOSE 5173
CMD ["npm", "run", "dev", "-w", "@faultline/web", "--", "--host", "0.0.0.0"]
