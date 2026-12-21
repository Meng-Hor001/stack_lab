#!/bin/sh
# Runs inside StackLab's private WSL distribution, never on the computer itself.
set -eu
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
pid=/run/stacklab-dockerd.pid
socket=/run/docker.sock
log=/var/log/stacklab-engine.log

alive() {
  # Docker writes this file without a line ending, which makes read report failure.
  id=$(cat "$pid" 2>/dev/null) && [ -n "$id" ] && kill -0 "$id" 2>/dev/null &&
    tr '\0' ' ' < "/proc/$id/cmdline" | grep -q '^/usr/bin/dockerd '
}

case "${1:-}" in
  install)
    # Windows programs cannot be started from containers or this distribution.
    printf '[automount]\nenabled=true\noptions=metadata\n[interop]\nenabled=false\nappendWindowsPath=false\n[user]\ndefault=root\n' > /etc/wsl.conf
    apk add --no-cache docker-engine docker-cli docker-cli-compose docker-cli-buildx iptables curl >/dev/null
    /usr/bin/dockerd --version >/dev/null
    /usr/bin/curl --version >/dev/null
    ;;
  start)
    alive && exit 0
    mountpoint -q /sys/fs/cgroup || mount -t cgroup2 cgroup2 /sys/fs/cgroup
    # Docker ignores swap limits when it runs in the top control group, which has no
    # memory.swap.max. Its own group has one. Docker still starts if this fails.
    group=/sys/fs/cgroup/stacklab
    { echo +memory > /sys/fs/cgroup/cgroup.subtree_control &&
      mkdir -p "$group" && echo $$ > "$group/cgroup.procs"; } 2>/dev/null || true
    rm -f "$pid" "$socket"
    # Only a private Unix socket. No TCP listener is ever configured.
    exec /usr/bin/dockerd --host "unix://$socket" --pidfile "$pid" > "$log" 2>&1
    ;;
  status) alive && [ -S "$socket" ] ;;
  stop)
    alive || exit 0
    kill "$id"
    n=0
    while kill -0 "$id" 2>/dev/null; do
      n=$((n + 1))
      [ "$n" -lt 60 ] || exit 1
      sleep 1
    done
    ;;
  *) exit 2 ;;
esac
