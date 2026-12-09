# syntax=docker/dockerfile:1
# The production image (ADR-0005): the API serving the built web app, with the command-line tools and the
# migrations. deploy/compose.yml runs it with PostgreSQL 18 and Caddy. CI runs the E2E journeys on it.

# The Node.js 24 base (.nvmrc). A build argument only so a network that inspects HTTPS can supply a copy
# that trusts its certificate; leave it as it is.
ARG NODE_IMAGE=node:24-bookworm-slim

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
