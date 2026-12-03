# Pharmacy PMS

Pharmacy Management System for Ethiopian community pharmacies: batch and expiry control (FEFO), point of sale,
prescriptions and controlled medicines, purchasing, finance and reports. ETB, Amharic and English, Ethiopian and
Gregorian calendars. Runs on premises, on the pharmacy's local network, without needing the internet.

**Status:** Phase 1 (requirements and architecture) approved on 2026-12-03. Phase 2 starts with milestone M0 (foundation).

- Requirements, architecture, data model, API and roadmap: [`docs/phase1-requirements-and-architecture.md`](docs/phase1-requirements-and-architecture.md)
- Architecture decisions: [`docs/adr/`](docs/adr/README.md)

## Getting started

Needs Node.js 24 (`.nvmrc`). From the repository root: `npm install`, then `npm run dev:api` and
`npm run dev:web` and open http://localhost:5173. All commands are listed in [`CLAUDE.md`](CLAUDE.md#commands).

Stack: Node.js 24 LTS, TypeScript, Express 5, PostgreSQL 18, React 19 + Vite, Docker Compose.
