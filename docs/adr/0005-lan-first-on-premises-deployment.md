# ADR-0005: LAN-first on-premises deployment

- **Status:** Accepted
- **Date:** 2026-12-03
- **Decision owner:** King2H
- **Related:** Phase 1 §2.4 G27–G29, §7.2, §7.9, D2, D9

## Context

Pharmacies have affordable hardware, unreliable internet and power interruptions. Docker Desktop on
low-end Windows PCs is slow and fragile.

## Decision

1. The server is a dedicated PC running **Ubuntu Server LTS + Docker Engine** (Docker Compose: Caddy,
   API serving the web app, PostgreSQL 18). Reference: 4 cores, 8 GB RAM, SSD, UPS. Minimum 4 GB RAM.
2. Counter PCs use Chrome/Edge over the local network with HTTPS from a local CA. Nothing is installed on
   them, except an optional local print agent for silent ESC/POS printing and the cash drawer.
3. Daily operation needs no internet. The internet is used only for off-site backups, updates and future sync.
4. No offline-first client in V1. If the server is down: UPS, tested restore, a paper fallback and a
   "late entry" mode that records paper sales afterwards with their real time (flagged and audited).
5. Backups: nightly encrypted `pg_dump` to a second disk/USB, before every upgrade and on demand; optional
   WAL archiving; optional off-site copy; weekly automatic test restore; a dashboard warning after 26 h.

## Consequences

**Positive**
- Works through internet outages. One place to update and back up.

**Negative / costs**
- The server PC is a single point of failure, mitigated by UPS and restore procedures.
- Needs basic Linux setup (covered by installer scripts and the installation guide).

## Alternatives considered

- **Docker Desktop on Windows:** too heavy for target hardware.
- **Offline-first terminals with sync:** high complexity and risk to stock accuracy in V1.

## Implementation

#22: one image (`Dockerfile`) with the API serving the web app, the command-line tools and the migrations;
`deploy/compose.yml` with PostgreSQL 18, a migrate step, the API and Caddy (`tls internal`); the installation
steps in `docs/deployment.md`. CI runs the E2E journeys on these images.
