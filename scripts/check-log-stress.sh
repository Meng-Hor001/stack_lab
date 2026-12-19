#!/usr/bin/env bash
set -euo pipefail
[[ "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${RUNNER_OS:-}" == Linux ]]
daemon() { docker --host unix:///var/run/docker.sock "$@"; }
before=$(daemon ps -aq --no-trunc)
[[ -z "$before" ]] || exit 1
run="stacklab-log-${GITHUB_RUN_ID:?}-$$"
cleanup() {
  if [[ $(daemon inspect --format '{{index .Config.Labels "stacklab.fixture"}}' "$id") == "$run" ]]; then
    daemon stop -t 2 "$id" >/dev/null
    daemon rm "$id" >/dev/null
  fi
}
id=$(daemon run -d --network none --label "stacklab.fixture=$run" --log-driver json-file \
  --log-opt max-size=8m --log-opt max-file=2 alpine:3.21 sh -c \
  'while true; do seq 1 800; sleep 0.1; done')
trap cleanup EXIT
STACKLAB_LOG_FIXTURE="$id" cargo test --offline --locked --workspace adapters::logs::sustained_follow -- --ignored --exact --nocapture | tee "$RUNNER_TEMP/stacklab-stress.log"
grep -q 'switches=50' "$RUNNER_TEMP/stacklab-stress.log"
cleanup
trap - EXIT
[[ "$(daemon ps -aq --no-trunc)" == "$before" ]]
