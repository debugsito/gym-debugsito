#!/usr/bin/env bash
# Post-deploy smoke for RUTA
set -euo pipefail
BASE="${1:-https://gym.debugsito.click}"

pass=0
fail=0
check() {
  local name="$1" url="$2" expect="${3:-}"
  local code body
  code=$(curl -sS --compressed -o /tmp/ruta-smoke.body -w '%{http_code}' "$url" || echo 000)
  if [[ "$code" != "200" ]]; then
    echo "FAIL $name HTTP $code"
    fail=$((fail + 1))
    return
  fi
  if [[ -n "$expect" ]]; then
    # text-only grep; skip binary (icons)
    if file /tmp/ruta-smoke.body | grep -qi 'image\|png\|jpeg'; then
      echo "OK   $name"
      pass=$((pass + 1))
      return
    fi
    body=$(head -c 8000 /tmp/ruta-smoke.body | tr -d '\000' || true)
    if ! grep -q "$expect" <<<"$body"; then
      echo "FAIL $name missing '$expect'"
      fail=$((fail + 1))
      return
    fi
  fi
  echo "OK   $name"
  pass=$((pass + 1))
}

echo "Smoke → $BASE"
# API container may need a few seconds after deploy
for i in 1 2 3 4 5; do
  if curl -sS --compressed -o /dev/null -w '%{http_code}' "$BASE/api/health" | grep -q 200; then
    break
  fi
  sleep 2
done
check health "$BASE/api/health" '"ok"'
check pulse "$BASE/api/pulse" 'sessions7d'
check index "$BASE/" 'RUTA'
check manifest "$BASE/manifest.webmanifest" 'short_name'
check sw "$BASE/sw.js" 'ruta-'
check icon "$BASE/icon-192.png"
check exercises "$BASE/exercises.json" 'Ab_Crunch'

echo "———"
echo "pass=$pass fail=$fail"
[[ "$fail" -eq 0 ]]
