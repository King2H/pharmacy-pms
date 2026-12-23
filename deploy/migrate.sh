#!/bin/sh
# Runs before the API starts (deploy/compose.yml): applies new migrations as the database owner, then creates
# or updates the API's own database user. Both are safe to run on every start. New migrations on a pharmacy's
# database first need a pre-upgrade backup from the last hour (docs/upgrade.md); the guard exits 1 otherwise.
set -eu
node /app/api/dist/migrate-guard.mjs /app/api/migrations
node-pg-migrate up --database-url-var MIGRATION_DATABASE_URL --migrations-dir /app/api/migrations
node /app/api/dist/app-role.mjs
