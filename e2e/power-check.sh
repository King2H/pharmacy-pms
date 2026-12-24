#!/usr/bin/env bash
# Power loss on the production images (#158, docs/power.md). Counters sell without pause while:
#   1. the power is cut: every container of the stack is killed at once;
#   2. the server shuts down on the UPS's low-battery signal: the operating system stops Docker, then starts it.
# After each, every sale the API had confirmed must be there as confirmed, the stock ledger and the audit chain
# must be sound, and the counters must sell again. The first must have needed PostgreSQL's crash recovery (so it
# really was a cut); the second must not (so the shutdown really was clean).
#
# A container cannot lose power, so this tests the software, not the disk: whether a server's own disk keeps what
# it has confirmed is the on-site plug-pull drill (docs/power.md).
#
# It starts from an empty stack and deletes its data. Never run it on a pharmacy's server.
#   POWER_CHECK_CONFIRM=yes e2e/power-check.sh
# POWER_CHECK_RESTART_DOCKER: how this machine stops and starts Docker (sudo systemctl restart docker).
set -euo pipefail
cd "$(dirname "$0")/.."

[ "${POWER_CHECK_CONFIRM:-}" = yes ] || {
  echo 'This deletes the stack'"'"'s data. Run it only on a test machine, with POWER_CHECK_CONFIRM=yes.' >&2
  exit 2
}
COMPOSE=${COMPOSE:-docker compose -f deploy/compose.yml --env-file deploy/.env}
RESTART_DOCKER=${POWER_CHECK_RESTART_DOCKER:-sudo systemctl restart docker}
work=$(mktemp -d)
trap 'kill "${counters:-}" 2>/dev/null || true; rm -rf "$work"' EXIT

say() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAILED: %s\n' "$*" >&2; exit 1; }
sql() { $COMPOSE exec -T postgres psql -U pms -d pms -tAXc "$1"; }
gen() { NODE_EXTRA_CA_CERTS="$work/root.crt" node e2e/drill/generate.ts "$@"; }
confirmed() { wc -l <"$work/confirmed" | tr -d ' '; }

# Counters selling in the background, until the server goes away.
start_counters() {
  gen stream >>"$work/counters.log" 2>&1 &
  counters=$!
  local want=$(($(confirmed) + 50))
  for _ in $(seq 120); do
    [ "$(confirmed)" -ge "$want" ] && return
    kill -0 "$counters" 2>/dev/null || { cat "$work/counters.log"; fail 'the counters stopped before the power went'; }
    sleep 1
  done
  fail 'the counters did not sell 50 sales in 2 minutes'
}
stop_counters() {
  wait "$counters" || { cat "$work/counters.log"; fail 'the counters failed (not because the server went away)'; }
  counters=
}
healthy() {
  for _ in $(seq 120); do
    [ "$($COMPOSE ps api --format '{{.Health}}' 2>/dev/null)" = healthy ] && return
    sleep 1
  done
  fail 'the API did not come back'
}

# Every confirmed sale is there as confirmed: number and total, with its lines and payments.
check_sales() {
  local ids expected found
  ids=$(awk '{ printf "%s'"'"'%s'"'"'", (NR > 1 ? "," : ""), $1 }' "$work/confirmed")
  expected=$(sort "$work/confirmed")
  found=$(sql "SELECT id || ' ' || number || ' ' || total FROM sale s WHERE id IN ($ids)
                 AND EXISTS (SELECT 1 FROM sale_line l WHERE l.sale_id = s.id)
                 AND EXISTS (SELECT 1 FROM sale_payment p WHERE p.sale_id = s.id)" | sort)
  [ "$found" = "$expected" ] || {
    diff <(echo "$expected") <(echo "$found") | head -20 >&2
    fail 'a sale the counter had confirmed is missing or changed'
  }
  $COMPOSE exec -T api node api/dist/ledger-check.mjs >/dev/null || fail 'the stock ledger is not sound'
  $COMPOSE exec -T api node api/dist/audit-verify.mjs >/dev/null || fail 'the audit chain is broken'
  echo "All $(confirmed) confirmed sales are there; the stock ledger and the audit chain are sound."
}
postgres_log() { docker logs --since "$1" "$($COMPOSE ps -aq postgres)" 2>&1; }

say 'A pharmacy, with products in stock and a counter'
$COMPOSE down -v --remove-orphans >/dev/null 2>&1
$COMPOSE up -d --wait >/dev/null 2>&1 || fail 'the stack did not start'
$COMPOSE exec -T api sh -c 'cat > /tmp/setup.json && node api/dist/setup.mjs /tmp/setup.json' <docs/setup.example.json >/dev/null
otp=$($COMPOSE exec -T api node api/dist/create-admin.mjs admin 'Power Check Administrator' |
  sed -n 's/.*One-time password: \(\S*\).*/\1/p')
docker run --rm -v pms_caddy-data:/data:ro postgres:18 cat /data/caddy/pki/authorities/local/root.crt >"$work/root.crt"
DRILL_ADMIN_PASSWORD=$otp DRILL_PRODUCTS=20 DRILL_SALES=20 DRILL_PATIENTS=5 DRILL_PRESCRIPTIONS=2 DRILL_SCAN_KB=20 \
  gen load >/dev/null
: >"$work/confirmed"
export DRILL_CONFIRMED=$work/confirmed

say 'PostgreSQL keeps what it confirms: fsync, synchronous_commit and full_page_writes are on'
settings=$(sql "SELECT string_agg(name || '=' || setting, ' ' ORDER BY name) FROM pg_settings
                WHERE name IN ('fsync', 'full_page_writes', 'synchronous_commit')")
[ "$settings" = 'fsync=on full_page_writes=on synchronous_commit=on' ] || fail "durability settings: $settings"
echo "$settings"

say 'The power is cut during sales'
start_counters
cut=$(date -u +%Y-%m-%dT%H:%M:%SZ)
# shellcheck disable=SC2046 # one ID per container
docker kill $($COMPOSE ps -q) >/dev/null
stop_counters
echo "$(confirmed) sales were confirmed before the cut."
$COMPOSE up -d --wait >/dev/null 2>&1 || fail 'the stack did not start after the cut'
log=$(postgres_log "$cut")
grep -q 'not properly shut down' <<<"$log" || fail 'PostgreSQL did not need crash recovery, so the power was not really cut'
check_sales

say 'The UPS battery runs low: the server shuts down during sales, then starts again'
start_counters
down=$(date -u +%Y-%m-%dT%H:%M:%SZ)
$RESTART_DOCKER
stop_counters
healthy
log=$(postgres_log "$down")
grep -q 'database system is shut down' <<<"$log" || { echo "$log" >&2; fail 'PostgreSQL did not shut down cleanly'; }
grep -q 'not properly shut down' <<<"$log" &&
  { echo "$log" >&2; fail 'PostgreSQL needed crash recovery after a clean shutdown'; }
echo 'PostgreSQL shut down cleanly, and every service came back by itself.'
check_sales

say 'The counters sell again'
DRILL_STREAM_LIMIT=5 DRILL_CONCURRENCY=1 gen stream
check_sales

say 'Power checks passed'
