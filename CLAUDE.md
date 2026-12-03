# Pharmacy PMS: guidance for Claude Code

Ethiopian Pharmacy Management System. Monorepo (npm workspaces, from M0): `apps/api` (Node 24, TypeScript strict,
Express 5, PostgreSQL 18, Kysely, node-pg-migrate), `apps/web` (React 19, Vite), `packages/shared` (zod contracts,
Money, Quantity, EthiopianDate).

The approved requirements and architecture are in `docs/phase1-requirements-and-architecture.md`, and the decisions in
`docs/adr/`. They take precedence over this summary.

## Commands

Run from the repository root with Node 24 (`.nvmrc`).

```bash
npm install          # install all workspaces
npm run dev:api      # API on :3000 (GET /api/v1/health)
npm run dev:web      # web on :5173, proxies /api to the API
npm run lint         # ESLint for api, web, shared
npm run typecheck    # tsc for shared, api, web
npm test             # shared unit tests and API tests
npm run test:web     # web component tests (jsdom)
npm run build        # API bundle (apps/api/dist) and web build (apps/web/dist)
```

CI (`.github/workflows/ci.yml`) runs the same checks on every pull request to `main`: *Lint, typecheck, audit*,
*Web tests and build*, *API tests (PostgreSQL 18)*. All three are required before merging. Run them locally first.

## Collaboration rules (the repository owner decides; follow these exactly)

The owner (King2H) owns the architecture, project decisions, code review and release management. Claude is the implementer.

- **Never commit or push unless the owner explicitly asks** in the current conversation.
- **Commit identity:** commits are authored as `King2H`. Before every commit, check `git config user.name` and
  `git config user.email`. If they show anything else, stop and ask. Never change the identity without permission.
- **No AI attribution in Git history:** no `Co-Authored-By` trailers and no session links in commit messages.
  No attribution footers in PR descriptions.
- **Never rewrite history** on `main` (no rebase, amend or force-push) without explicit permission.
- Feature PRs into `main` are merged by the owner (squash and merge). Keep each PR small and tied to one issue.
- Do not move to the next milestone before the owner has reviewed and approved the current one.

## Rules that must never be broken (ADR-0004)

- Stock is integer base units. Only the `inventory` module writes stock tables.
- `stock_movement` and posted documents are append-only. Corrections are reversal documents. Never delete business data.
- Sellability (not expired, not blocked/recalled, sellable location) is checked inside the transaction that issues stock.
- FEFO is the default. Overrides need a permission and a reason.
- Money is `numeric` in the database, decimal strings in the API, `Money` in code. No floating-point money.
- SQL is always parameterized. Branch scope comes from the session, never from the client.
- Every bug fix comes with a regression test that fails before the fix.
