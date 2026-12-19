#!/usr/bin/env bash
# Run with an already built image and an explicit local daemon socket.
set -euo pipefail
case "${STACKLAB_TEST_ENGINE:-}" in
  podman) socket="unix://${XDG_RUNTIME_DIR:?}/podman/podman.sock" ;;
  native) socket="unix://${XDG_RUNTIME_DIR:?}/stacklab-runtime/docker.sock" ;;
  local) socket="unix:///var/run/docker.sock" ;;
  *) echo 'Set STACKLAB_TEST_ENGINE to local, podman or native.' >&2; exit 2 ;;
esac
image=${1:?Pass the built orders image}
run="stacklab-orders-$(date +%s)-$$"
daemon() { docker --host "$socket" "$@"; }
before=$(daemon ps -aq --no-trunc | sort)
fixture=""
cleanup_fixture() {
  if [[ -n "$fixture" && $(daemon inspect --format '{{index .Config.Labels "stacklab.fixture"}}' "$fixture") == "$run" ]]; then
    daemon stop "$fixture" >/dev/null
    daemon rm "$fixture" >/dev/null
    fixture=""
  fi
}
trap cleanup_fixture EXIT
unset STACKLAB_PREVIOUS_ID
for port in 18080 18081; do
  fixture=$(daemon run -d --name "$run" --label "stacklab.fixture=$run" -p "127.0.0.1:$port:8000" "$image")
  for attempt in {1..40}; do
    if curl --noproxy '*' -fsS --max-time 1 "http://127.0.0.1:$port/health" >/dev/null 2>&1; then break; fi
    sleep .25
  done
  STACKLAB_ORDERS_ID="$fixture" STACKLAB_ORDERS_PORT="$port" cargo test --offline --locked --workspace commands::requests::orders_service -- --ignored --exact --nocapture
  export STACKLAB_PREVIOUS_ID="$fixture"
  cleanup_fixture
done
[[ "$before" == "$(daemon ps -aq --no-trunc | sort)" ]]
