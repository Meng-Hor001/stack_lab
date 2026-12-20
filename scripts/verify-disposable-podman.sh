#!/usr/bin/env bash
# Only run on an empty GitHub-hosted runner. Never fall back to the Docker daemon.
set -euo pipefail
[[ ${RUNNER_ENVIRONMENT:-} == github-hosted && ${RUNNER_OS:-} == Linux && $EUID != 0 ]]
unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH CONTAINER_HOST CONTAINER_CONNECTION
export STACKLAB_TEST_ENGINE=podman
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
socket="$XDG_RUNTIME_DIR/podman/podman.sock"
[[ -d $XDG_RUNTIME_DIR && -O $XDG_RUNTIME_DIR && ! -e $socket ]]
mkdir -p -m 700 "$(dirname "$socket")"
existing=$(podman ps -aq)
[[ -z $existing ]]
podman pull docker.io/library/alpine:3.21
podman pull docker.io/library/nginx:alpine
sed 's|^FROM python:|FROM docker.io/library/python:|' fixtures/orders-api/Dockerfile |
  podman build -f - -t localhost/stacklab-orders:ci fixtures/orders-api
fixture=$(mktemp -d)
service=""
terminal=""
cleanup() {
  if [[ -n $terminal ]]; then podman rm -f "$terminal" || true; fi
  if [[ -n $service ]]; then kill "$service" || true; wait "$service" || true; fi
  rm -f "$fixture/compose.yaml"
  rmdir "$fixture"
}
trap cleanup EXIT
start_service() {
  podman system service --time=0 "unix://$socket" &
  service=$!
  for _ in {1..50}; do
    if curl -q -fsS --max-time 2 --unix-socket "$socket" http://localhost/_ping >/dev/null 2>&1; then return; fi
    sleep .2
  done
  echo 'Rootless Podman API failed to start' >&2
  exit 1
}
failed=0
run_case() {
  if ! cargo test --offline --locked --workspace "$1" -- --ignored --exact --nocapture | tee "$fixture.log" ||
     ! grep -Fx "test $1 ... ok" "$fixture.log"; then
    echo "::error::Podman check failed for $1"
    failed=1
  fi
  rm "$fixture.log"
}
start_service
run_case adapters::volume::tests::live_recovery
run_case adapters::inventory::actions::tests::temporary_resources
run_case adapters::inventory::actions::live_management
terminal=$(podman run -d --name "stacklab-term-test-$$" docker.io/library/alpine:3.21 sleep 240)
export STACKLAB_TEST_TERMINAL_ID="$terminal"
run_case adapters::terminal::container_shell
podman rm -f "$terminal"
terminal=""
cat > "$fixture/compose.yaml" <<'YAML'
name: stacklab-ci
services:
  web:
    image: docker.io/library/nginx:alpine
YAML
export STACKLAB_PROJECT_FIXTURE="$fixture/compose.yaml"
run_case adapters::compose::live_compose_project
kill "$service"
wait "$service" || true
service=""
start_service
bash scripts/check-orders.sh localhost/stacklab-orders:ci
remaining=$(podman ps -aq)
[[ -z $remaining ]]
exit "$failed"
