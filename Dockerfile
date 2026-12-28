# syntax=docker/dockerfile:1
# The production image (ADR-0005): the API serving the built web app, with the command-line tools and the
# migrations. deploy/compose.yml runs it with PostgreSQL 18 and Caddy. CI runs the E2E journeys on it.

# The base images, as stages a build argument can name. A build argument only so a network that inspects HTTPS
# can supply a copy that trusts its certificate; leave them as they are.
ARG NODE_IMAGE=node-base
ARG POSTGRES_IMAGE=postgres-base

# Pinned by digest (#181), so a build uses the image that was tested; Dependabot proposes each new digest. The tag
# says which line: Node.js 24 (.nvmrc), and PostgreSQL 18 for the backup service, whose pg_dump matches the server
# (#151) because deploy/compose.yml pins the server to the same digest.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS node-base
FROM postgres:18@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc AS postgres-base

FROM ${NODE_IMAGE} AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build

# Only the API's runtime packages. @pms/shared is bundled into the API, so its link is dropped.
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --workspace=apps/api --no-audit --no-fund && rm -rf node_modules/@pms

# The backup service (#151, docs/backup.md): PostgreSQL 18's own pg_dump, pg_restore and gpg, with Node.js and the
# API's bundled `backup` command. deploy/compose.yml builds it with `target: backup`.
FROM ${NODE_IMAGE} AS node
FROM ${POSTGRES_IMAGE} AS backup
ENV NODE_ENV=production
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY --from=build /src/apps/api/dist api/dist
# Runs as root: it reads Caddy's certificate authority key (root-only) into the configuration archive, and writes to
# the backup folder whoever owns it. It reaches the database over the network as the database owner.
RUN mkdir -p /backups /backup-key /config
ENTRYPOINT ["node", "--enable-source-maps", "/app/api/dist/backup.mjs"]
CMD ["schedule"]

# The application image (the default target, built last).
FROM ${NODE_IMAGE}
ENV NODE_ENV=production \
    WEB_DIR=/app/web \
    PATH=/app/node_modules/.bin:$PATH
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY --from=build /src/apps/api/dist api/dist
COPY --from=build /src/apps/api/src/db/migrations api/migrations
COPY --from=build /src/apps/web/dist web
COPY deploy/migrate.sh bin/migrate.sh
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=6 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "api/dist/server.mjs"]
