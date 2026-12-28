# Counter load test and security scan

Phase 3 QA, CA-10 (#175). This records how the counter was loaded and scanned, on which machine, what was measured,
and what the scan found.

Targets, from NFR-1 (`docs/phase1-requirements-and-architecture.md`), with 6 terminals:

- sale completion p95 ≤ 500 ms;
- product search p95 ≤ 200 ms.

From CA-10: no High alerts in the ZAP baseline scan.

## Counter load test

### How it runs

`e2e/load/counter-load.spec.ts` runs on the production images, as the E2E journeys do. The first-installation
journey sets up a fresh installation first (`e2e/load.config.ts`). It runs on demand, not on every PR: timings on
shared CI runners vary too much to gate on.

From a fresh stack:

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env down -v
```

```bash
docker compose -f deploy/compose.yml --env-file deploy/.env up -d --build --wait
```

```bash
npm run test:load
```

On GitHub: **Actions → Counter load test → Run workflow** (`.github/workflows/load.yml`). The results are kept with
the run.

Settings (environment variables):

| Variable | Default | What |
|---|---|---|
| `LOAD_TILLS` | 6 | Tills selling at once |
| `LOAD_SECONDS` | 300 | How long they sell |
| `LOAD_PRODUCTS` | 1000 | Products in the catalogue |

What it does:

1. **Setup.** The owner imports the catalogue: each product with a unit, a price and stock. They add one cashier
   and one cash drawer per till. Each cashier signs in on their own till, chooses a password and opens a shift.
2. **Peak.** Every till repeats a sale, as the counter screen sends it:
   - one to five lines; for each line, two product searches as the cashier types (3 and 5 letters), then the
     product's counter details once picked;
   - the sale is paid in cash, with the amount handed over.

   The pauses stand for the cashier and the customer, and are short on purpose: 0.3 s between searches, 1 s
   between lines, 4 s between sales. A till sells about 7 sales a minute, many times a busy hour at a pharmacy
   counter.
3. **Back office**, at the same time. Every 10 seconds the owner opens one of: the dashboard, the day's sales
   report (by day, by product), the stock valuation, the day close summary.
4. **The end of the day.** Each cashier counts and closes their shift, then the owner closes the day.

Timings are taken at the client, through Caddy over HTTPS, as a counter PC sees them. The run fails if:

- a request fails;
- the sale p95 is not under 500 ms;
- the search p95 is not under 200 ms.

The results are attached to the test as `load-results.json`. They include CPU and memory of each container,
sampled every 5 seconds.

### Results (27 December 2026)

**The machine.** A cloud development container, not the reference server:

- 4 cores (Intel Xeon, 2.10 GHz), 15 GB of memory;
- Docker 29.9;
- the load generator ran on the same machine as the stack, sharing its cores.

The reference server in NFR-1 is 4 cores, 8 GB and an SSD. The owner runs the same test on the pharmacy's server
before go-live (below).

**Six tills, 300 seconds, 1,000 products:**

| Request | Count | Failed | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---|---|---|---|---|---|
| Sale completion (`POST /sales`) | 202 | 0 | 29.4 | **41.0** | 47.9 | 52.0 |
| Product search (`GET /products?search=`) | 1,230 | 0 | 10.3 | **13.7** | 18.6 | 40.3 |
| Counter product details | 615 | 0 | 11.1 | 14.7 | 20.0 | 29.7 |
| Reports (all kinds) | 30 | 0 | 19.3 | 124.8 | 127.5 | 127.5 |

- **Throughput:** 40.4 sales a minute across the six tills.
- **Reports:** the slowest was the dashboard at 127 ms. The sales report took at most 22 ms, the stock valuation
  32 ms, and the day close summary 17 ms.
- **Day close:** closing the day took 14 ms.

Both NFR-1 targets are met, with a wide margin: the sale p95 is 41 ms (target 500), and the search p95 is 14 ms
(target 200).

Server use during the peak:

| Container | CPU mean | CPU max | Memory max |
|---|---|---|---|
| API | 5.3% | 19.6% | 348 MiB |
| PostgreSQL | 5.0% | 9.5% | 127 MiB |
| Caddy | 0.6% | 1.3% | 33 MiB |
| Backup | 0.1% | 1.0% | 42 MiB |

CPU is a share of one core, as `docker stats` reports it.

**Headroom: 24 tills, 120 seconds** (four times NFR-1's terminals, `LOAD_TILLS=24 LOAD_SECONDS=120`):

| Request | Count | Failed | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---|---|---|---|---|---|
| Sale completion | 340 | 0 | 26.4 | 37.7 | 52.5 | 60.5 |
| Product search | 1,936 | 0 | 9.2 | 12.8 | 16.8 | 41.3 |
| Counter product details | 968 | 0 | 10.1 | 13.6 | 15.4 | 28.3 |
| Reports (all kinds) | 12 | 0 | 18.6 | 113.3 | 113.3 | 113.3 |

At 170 sales a minute, the timings barely moved. The highest CPU readings were 24.7% for the API and 23.7% for
PostgreSQL; memory stayed under 320 MiB for the API and 132 MiB for PostgreSQL.

### Not covered here

- **The 5-year dataset** (NFR-2: 15k products, 50k lots, 4M stock movements). This run used a pilot-sized catalogue
  on a fresh database. NFR-2 is a separate QA item of epic #10.
- **The reference server.** Run `npm run test:load` against the pharmacy's own server before go-live. Point it at
  that server with `E2E_BASE_URL`, after a fresh installation, and record the result here. Docker is then not on
  the same machine, so the server CPU and memory columns stay empty.
- **Real counter PCs and the network.** The test calls the API directly, so it leaves out the browser's own work
  and the pharmacy's network.

## Security scan (ZAP baseline)

### How it runs

`e2e/zap-scan.sh` runs in the CI E2E job on every PR, after the journeys, on the same installation. It runs the
OWASP ZAP baseline scan (`zap-baseline.py`, passive checks only) twice:

- **Signed out**, on `https://localhost/`.
- **Signed in** as the owner. `e2e/zap/session.spec.ts` signs in with the password and a two-step code. Every
  request of the scan carries that session's cookie, and ZAP's browser crawler opens the app's pages.

A High alert fails the run. The reports (HTML and JSON) are kept with the CI run as `zap-reports`.

The image is `zaproxy/zap-stable` from Docker Hub, which the ZAP project publishes. `ZAP_IMAGE` selects another,
such as `ghcr.io/zaproxy/zaproxy:stable`.

To run it locally, after the E2E journeys:

```bash
e2e/zap-scan.sh
```

### A change the scan needed

ZAP is a Java program, and Java does not send the server's name (SNI) for a one-word host such as `localhost`. Caddy
chooses its certificate by that name, so it refused the connection. `deploy/Caddyfile` now sets
`default_sni {$PMS_HOST}`: a client that sends no name gets the site's certificate. Browsers always send the name,
so what counter PCs get does not change.

### Results (27 December 2026)

ZAP 2.17.1. Locally, the signed-out scan saw 7 addresses and the signed-in scan 55 (pages of the app and the API
calls they make). The first run in CI, on PR #176, saw 7 and 74, and raised the alerts marked "CI only" below as
well: its crawler reached more pages, and the image was pulled afresh.

**No High alerts.**

| Risk | Alert | Seen | Outcome |
|---|---|---|---|
| Medium | CSP: Wildcard Directive (10055) | both | **Fixed in #181.** The policy now names only the app's own address (`'self'`), with no `https:` or `data:` source. |
| Medium | CSP: style-src unsafe-inline (10055) | both | **Fixed in #181.** No `'unsafe-inline'`: the app's styles are all in its own stylesheet, and the few inline styles React sets through the DOM are not governed by the policy. |
| Low | Private IP Disclosure (2) | signed in | **Proposed: accept.** The audit log shows the owner the address each sign-in came from (`172.18.0.1`, this test machine's own address as Docker sees it). Showing it is the audit log's purpose, to a user allowed to read it. |
| Info | Information in Browser localStorage (120000) | signed in | **Proposed: accept.** The app keeps the language and the menu's state (`pms.language`, `pms.sidebar.open`, `pms.sidebar.rail`), nothing about patients or sales. |
| Info | Suspicious Comments (10027) | both | **Proposed: accept.** The word "administrator" in an English help text about the break-glass console, inside the app's script. It is no secret. |
| Info | Re-examine Cache-control Directives (10015) | both | **Fixed in #181, with a notice left.** Every API answer now sends `Cache-Control: no-store`, errors included. See the #181 rescan below. |
| Info | Modern Web Application (10109) | both | No action: ZAP noting that the app is built with JavaScript. |
| Low | Cross-Origin-Embedder-Policy Header Missing or Invalid (90004) | both, CI only | **Left open by the owner (#181).** Not part of CA-14's scope. |
| Low | Permissions Policy Header Not Set (10063) | both, CI only | **Left open by the owner (#181).** Not part of CA-14's scope. |
| Info | Storable and Cacheable / Storable but Non-Cacheable / Non-Storable Content (10049) | both, CI only | Covered by the Cache-Control item above. |

#### Rescan after #181 (28 December 2026)

Same scan, locally, after the tuned policy and `no-store` (CA-14). **No High or Medium alerts.** Both CSP alerts and the
missing `Cache-Control` are gone. Two notices are new:

| Risk | Alert | Outcome |
|---|---|---|
| Low | CSP: Notices (10055): "The report-uri directive has been deprecated in favor of the new report-to directive" | **Proposed: accept.** The policy sends both on purpose: Chromium browsers report through `report-to`, and browsers without it, such as Firefox, through `report-uri`. Each reports a violation once. |
| Info | Re-examine Cache-control Directives (10015), on `/` and three API answers | **Proposed: accept.** ZAP asks for `no-cache, no-store, must-revalidate` together; `no-store` alone already stops the browser from keeping an answer. The page `/` is `no-cache`: it holds no data, and it is checked again on every load so a new version is picked up. |

The E2E journeys now fail on any Content Security Policy violation in the browser (`e2e/support/csp.ts`), so a
screen that needs more than the policy allows is caught before a release.

The owner decides each "Proposed" and "Open" item. The scan's passive checks cover what the pages and API
responses show; they do not attack the API. An active scan and the ASVS L2 review are separate items of epic #10.
