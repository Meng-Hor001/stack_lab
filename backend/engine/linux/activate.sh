#!/bin/sh
# Run as your regular user. Only the optional system alias needs sudo.
set -eu
cd "$(dirname "$0")"
case "${1:-}" in
    --alias|'') ;;
    *) echo 'Usage: ./activate.sh [--alias]' >&2; exit 2 ;;
esac
if [ "$(id -u)" = 0 ]; then echo 'Use a normal desktop account.' >&2; exit 1; fi
./stacklab-engine setup
./stacklab-engine start
./stacklab-engine status
endpoint=$(./stacklab-engine socket)
socket=${endpoint#unix://}
test -S "$socket" && test ! -L "$socket" || { echo "Expected a private socket at $socket" >&2; exit 1; }
unset DOCKER_CONTEXT DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_TLS DOCKER_CERT_PATH
docker --host "$endpoint" info --format 'StackLab server {{.ServerVersion}} ({{.ID}})'
docker --host "$endpoint" ps -a
if [ "${1:-}" = --alias ]; then
    config=/etc/tmpfiles.d/stacklab-socket.conf
    alias_path=/run/stacklab/docker.sock
    rule=$(./socket-config.sh)
    if [ -L /run/stacklab ] || [ -L "$config" ]; then
        echo 'Refusing a redirected StackLab directory or configuration.' >&2; exit 1
    fi
    if [ -e /run/stacklab ] && [ ! -f "$config" ]; then
        echo '/run/stacklab already exists without a matching rule. Leaving it untouched.' >&2; exit 1
    fi
    if [ ! -e "$config" ]; then
        printf 'Install the following rule for this workstation? Type yes to continue.\n%s\n' "$rule"
        read -r answer
        [ "$answer" = yes ] || exit 1
        printf '%s\n' "$rule" | sudo /usr/bin/dd of="$config" conv=excl status=none
    fi
    [ "$(cat "$config")" = "$rule" ] || { echo 'Existing rule differs. Leaving it untouched.' >&2; exit 1; }
    sudo /usr/bin/systemd-tmpfiles --create "$config"
    [ "$(readlink "$alias_path")" = "$socket" ] || { echo 'Unexpected alias target.' >&2; exit 1; }
    docker --host "unix://$alias_path" ps
fi
if docker context inspect stacklab >/dev/null 2>&1; then
    existing=$(docker context inspect stacklab --format '{{.Endpoints.docker.Host}}')
    if [ "$existing" != "$endpoint" ]; then
        echo "Existing stacklab context points elsewhere. Use docker --host $endpoint ps" >&2
        exit 1
    fi
else
    docker context create stacklab --docker "host=$endpoint"
fi
docker --context stacklab ps
echo 'Ready. Use docker --context stacklab ps. Your default context was left unchanged.'
