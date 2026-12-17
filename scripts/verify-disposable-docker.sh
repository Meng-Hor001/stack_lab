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

docker --host "$socket" pull nginx:alpine
STACKLAB_TEST_ENGINE=local cargo test --locked --workspace adapters::live::container_lifecycle -- --ignored --exact
