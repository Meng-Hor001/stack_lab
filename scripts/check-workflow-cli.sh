#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
binary=${1:-target/release/stacklab}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
"$binary" --check-workflow fixtures/workflows/orders.json >"$tmp/result"
python3 -c 'import json,sys; assert json.load(sys.stdin) == {"valid":True,"checks":2}' <"$tmp/result"
printf '{}\n' >"$tmp/invalid.json"
status=0
"$binary" --check-workflow "$tmp/invalid.json" >"$tmp/out" 2>"$tmp/error" || status=$?
test "$status" = 2
test ! -s "$tmp/out"
python3 -c 'import json,sys; assert json.load(sys.stdin)["error"]' <"$tmp/error"
