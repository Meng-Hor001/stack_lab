#!/bin/sh
set -eu

# StackLab's Linux Local profile uses this socket regardless of Docker context.
if [ "${RUNNER_ENVIRONMENT:-}" != github-hosted ] || [ "${RUNNER_OS:-}" != Linux ]; then
  echo "Skipping Docker lifecycle test: requires a fresh GitHub-hosted Linux runner." >&2
  exit 1
fi

unset DOCKER_HOST DOCKER_CONTEXT DOCKER_TLS_VERIFY DOCKER_CERT_PATH
socket=unix:///var/run/docker.sock
containers=$(docker --host "$socket" ps --all --quiet)
if [ -n "$containers" ]; then
  echo "Refusing to run the lifecycle test on an engine with existing containers." >&2
  exit 1
fi

STACKLAB_TEST_ENGINE=local cargo test --locked --workspace adapters::inventory::actions::tests::temporary_resources -- --ignored --exact
docker --host "$socket" pull nginx:alpine
STACKLAB_TEST_ENGINE=local cargo test --locked --workspace adapters::live::container_lifecycle -- --ignored --exact

# Verify a container created by Compose appears in the same inventory as docker run.
fixture=$(mktemp -d)
cat > "$fixture/compose.yaml" <<'YAML'
services:
  web:
    image: nginx:alpine
YAML
compose() {
  docker --host "$socket" compose -p stacklab-ci -f "$fixture/compose.yaml" "$@"
}
trap 'compose down; rm -f "$fixture/compose.yaml"; rmdir "$fixture"' EXIT
compose up -d
export STACKLAB_COMPOSE_ID="$(compose ps -q web)"
test -n "$STACKLAB_COMPOSE_ID"
cargo test --locked --workspace adapters::live::compose_discovery -- --ignored --exact
