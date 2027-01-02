#!/usr/bin/env bash
set -euo pipefail
suite=${1:-full}
case "$suite" in
  full) modes="code raw" ;;
  smoke) modes=code ;;
  access|onboarding) modes=raw ;;
  *) echo "Use smoke, access, onboarding or full" >&2; exit 2 ;;
esac
root=$(cd "$(dirname "$0")/../.." && pwd)
fixture=$(mktemp -d "$root/node_modules/.probe-XXXXXXXX")
pid=""
stop_worker() {
  if [[ -n "$pid" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    pid=""
  fi
}
cleanup() {
  stop_worker
  rm -rf "$fixture"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

# Isolate Wrangler's configuration, credentials and D1 state from the developer's checkout.
cp -R "$root/src" "$root/migrations" "$root/wrangler.jsonc" "$root/package.json" "$fixture/"
mkdir "$fixture/web"
cp -R "$root/web/static" "$fixture/web/"
cp "$root/web/public-info.ts" "$fixture/web/"
cp "$root/tests/e2e/google-provider.mjs" "$root/tests/e2e/onboarding-provider.mjs" "$fixture/src/"
{ echo 'import "./google-provider.mjs";'; cat "$root/src/index.ts"; } >"$fixture/src/index.ts"
cd "$fixture"
wrangler="$root/node_modules/.bin/wrangler"
export WRANGLER_SEND_METRICS=false NO_COLOR=1
"$wrangler" d1 migrations apply DB --local --env=""
if [[ -n "${CHROME_BIN:-}" ]]; then
  CHROME_BIN=$(command -v "$CHROME_BIN")
elif [[ -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ]]; then
  CHROME_BIN="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
else
  CHROME_BIN=$(command -v google-chrome || command -v chromium || true)
fi
export CHROME_BIN SETUP_TOKEN=local-probe
if [[ "$suite" == access && -z "$CHROME_BIN" ]]; then echo "Set CHROME_BIN to run the access checks" >&2; exit 1; fi
run_cases() {
  for test in "$@"; do
    node "$root/tests/e2e/$test.mjs"
  done
}
for mode in $modes; do
  "$wrangler" dev --local --env="" --port 0 --inspector-port 0 --ip 127.0.0.1 \
    --var "SETUP_TOKEN:local-probe" --var "MCP_MODE:$mode" >worker.log 2>&1 &
  pid=$!
  base=""
  for ((i=0; i<150; i++)); do
    base=$(sed -nE 's|.*Ready on (http://127\.0\.0\.1:[0-9]+).*|\1|p' worker.log | tail -1)
    [[ -z "$base" ]] || break
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.2
  done
  if [[ -z "$base" ]]; then cat worker.log >&2; exit 1; fi
  if [[ "$mode" == code && -n "${CHROME_BIN:-}" ]]; then
    "$CHROME_BIN" --headless --disable-gpu --no-first-run --user-data-dir="$fixture/chrome" \
      --virtual-time-budget=5000 --dump-dom "$base" >dashboard.html
    grep -Eq '<button[^>]*>Unlock setup</button>' dashboard.html
    echo "PASS Chrome rendered the dashboard sign-in form"
  fi
  export BASE="$base" MODE="$mode"
  run_cases probe
  if [[ "$suite" == full ]]; then
    run_cases crawler-operations sites policies visibility engines
  else
    run_cases sites policies
  fi
  if [[ "$mode" == raw && "$suite" != onboarding ]]; then
    "$wrangler" d1 execute DB --local --env="" --command="INSERT INTO settings (key,value,updated_at) VALUES ('oauth_state:expired','expired',unixepoch()-901),('oauth_state','legacy',unixepoch())"
    run_cases google-flows agent-oauth
  fi
  if [[ "$mode" == raw && "$suite" == full ]]; then
    run_cases provisioning signals portfolio pages experiments discovery studies evidence actions vitals clarity tasks
    "$wrangler" d1 execute DB --local --env="" --command="UPDATE site_tasks SET lease_until=unixepoch()-1,revision=revision+1 WHERE external_id='expiry-probe'"
    run_cases task-expiry releases bing-ai coverage traffic navigation sitemaps inventory logs inbox setup
    if [[ -n "$CHROME_BIN" ]]; then
      run_cases workspace
      if [[ "${DASHBOARD_BENCHMARK:-}" == 1 ]]; then run_cases dashboard-benchmark; fi
    fi
    run_cases inbox-load
  fi
  if [[ "$mode" == raw ]]; then
    if [[ "$suite" != access ]]; then run_cases onboarding; fi
    run_cases website-grants
    if [[ -n "$CHROME_BIN" ]]; then run_cases consent-ui; fi
  fi
  stop_worker
done
