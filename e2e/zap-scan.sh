#!/usr/bin/env bash
# The OWASP ZAP baseline scan (#175, CA-10): passive checks of what the stack serves, signed out and signed in as
# the owner. Runs after the E2E journeys, on the same installation. A High alert fails the run; the others are
# listed for the report (docs/performance.md). The reports are kept in test-results/zap/.
set -euo pipefail
cd "$(dirname "$0")/.."

image="${ZAP_IMAGE:-zaproxy/zap-stable}"
target="${ZAP_TARGET:-https://localhost/}"
out="test-results/zap"
mkdir -p "$out"
chmod 777 "$out"

npx playwright test -c e2e/zap.config.ts
cookie="$(cat "$out/session-cookie.txt")"
rm -f "$out/session-cookie.txt"

scan() {
  local name="$1"
  shift
  # -I: warnings do not fail the scan here; the High count below does.
  docker run --rm --network host -v "$PWD/$out:/zap/wrk:rw" "$image" \
    zap-baseline.py -t "$target" -I -m 2 -J "$name.json" -r "$name.html" "$@"
}

scan signed-out
# Signed in: every request carries the owner's session cookie, and the browser crawler opens the app's pages.
scan signed-in -j -z "-config replacer.full_list(0).description=session \
  -config replacer.full_list(0).enabled=true \
  -config replacer.full_list(0).matchtype=REQ_HEADER \
  -config replacer.full_list(0).matchstr=Cookie \
  -config replacer.full_list(0).regex=false \
  -config replacer.full_list(0).replacement=$cookie"

node --input-type=module - "$out" <<'EOF'
import { readFileSync } from 'node:fs';
const [dir] = process.argv.slice(2);
const risk = { 3: 'High', 2: 'Medium', 1: 'Low', 0: 'Informational' };
let high = 0;
for (const name of ['signed-out', 'signed-in']) {
  const report = JSON.parse(readFileSync(`${dir}/${name}.json`, 'utf8'));
  const alerts = report.site.flatMap((site) => site.alerts);
  console.log(`\n${name}: ${alerts.length} alert type(s)`);
  for (const alert of alerts.sort((a, b) => b.riskcode - a.riskcode)) {
    console.log(`  ${risk[alert.riskcode]}  ${alert.pluginid}  ${alert.name}  (${alert.count} URL(s))`);
    if (alert.riskcode === '3') high += 1;
  }
}
if (high > 0) {
  console.error(`\n${high} High alert type(s): fix them before merging.`);
  process.exit(1);
}
console.log('\nNo High alerts.');
EOF
