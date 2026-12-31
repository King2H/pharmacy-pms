# Pharmacy PMS

Pharmacy Management System for Ethiopian community pharmacies: batch and expiry control (FEFO), point of sale,
prescriptions and controlled medicines, purchasing, finance and reports. ETB, Amharic and English, Ethiopian and
Gregorian calendars. Runs on premises, on the pharmacy's local network, without needing the internet.

**Status:** Phase 1 (requirements and architecture) approved on 2026-12-03. Phase 2 starts with milestone M0 (foundation).

- Requirements, architecture, data model, API and roadmap: [`docs/phase1-requirements-and-architecture.md`](docs/phase1-requirements-and-architecture.md)
- Architecture decisions: [`docs/adr/`](docs/adr/README.md)
- Installing a pharmacy server: [`docs/deployment.md`](docs/deployment.md)
- User manual for the pharmacy staff: [`docs/user-manual.md`](docs/user-manual.md)
- V1 acceptance test and traceability: [`docs/acceptance-test.md`](docs/acceptance-test.md)
- Compliance validation checklist (pilot pharmacy, pharmacist, tax adviser): [`docs/compliance-checklist.md`](docs/compliance-checklist.md)

## Getting started

Needs Node.js 24 (`.nvmrc`) and Docker for the development database. Step-by-step setup (Windows):
[`docs/development.md`](docs/development.md). All commands are listed in [`CLAUDE.md`](CLAUDE.md#commands).

Stack: Node.js 24 LTS, TypeScript, Express 5, PostgreSQL 18, React 19 + Vite, Docker Compose.
