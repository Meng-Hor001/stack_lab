#!/bin/sh
# Generate a systemd-tmpfiles rule as the user who runs StackLab.
set -eu
uid=$(id -u)
if [ "$uid" = 0 ] || [ "${XDG_RUNTIME_DIR:-}" != "/run/user/$uid" ]; then
    echo "Run from your regular Linux desktop session with XDG_RUNTIME_DIR=/run/user/$uid." >&2
    exit 1
fi
printf '%s\n' 'd /run/stacklab 0755 - - -' \
    "L /run/stacklab/docker.sock - - - - /run/user/$uid/stacklab-runtime/docker.sock"
