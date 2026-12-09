#!/bin/sh
# Runs before the API starts (deploy/compose.yml): applies new migrations as the database owner, then creates
# or updates the API's own database user. Both are safe to run on every start.
set -eu
node-pg-migrate up --database-url-var MIGRATION_DATABASE_URL --migrations-dir /app/api/migrations
node /app/api/dist/app-role.mjs
