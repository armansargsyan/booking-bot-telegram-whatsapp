# syntax=docker/dockerfile:1
#
# Production image of the api (Cloud Run). The build context is the Nx build
# output, not the repo, so nothing but the bundles and the pruned manifests
# can end up in the image (no sources, .env or keys):
#
#   npx nx build api
#   docker build -f apps/api/Dockerfile -t booking-bot-api dist/apps/api
#
# dist/apps/api holds main.js (the server), the script entries a Cloud Run Job
# can run (seed-demo.js, grant-owner.js, telegram-webhook.js; see
# docs/DEPLOY.md) and the package.json + package-lock.json that
# generatePackageJson prunes to the api's runtime dependencies.
# apps/api/Dockerfile.dockerignore limits the context to those files (the
# local-only telegram-poll.js and eval-intents.js stay out).

# Pinned by digest (reproducible builds); bump it with the tag when updating Node.
ARG NODE_IMAGE=node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530

# ── Runtime dependencies only ────────────────────────────────
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: no install scripts run (none are needed at runtime).
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
  && npm cache clean --force

# ── Runtime ──────────────────────────────────────────────────
FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
  NODE_OPTIONS=--enable-source-maps
WORKDIR /app
# Owned by root and read-only for the app user: the process can't modify its
# own code or dependencies.
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY *.js *.js.map ./

# Cloud Run sets PORT (8080); the api reads it (default 3000).
EXPOSE 8080
USER node
# Cloud Run Jobs override the arguments, e.g. `seed-demo.js --confirm`.
ENTRYPOINT ["node"]
CMD ["main.js"]
