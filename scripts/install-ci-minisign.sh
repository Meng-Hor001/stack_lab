#!/usr/bin/env bash
# Ubuntu 22.04 does not package minisign. Use the same verifier for both CI jobs.
set -euo pipefail
: "${RUNNER_TEMP:?}" "${GITHUB_PATH:?}"
dir=$(mktemp -d "$RUNNER_TEMP/minisign.XXXXXXXX")
cd "$dir"
curl --fail --silent --show-error --location --retry 3 --proto '=https' \
  https://github.com/jedisct1/minisign/releases/download/2.0.1/minisign-2.0.1-linux.tar.gz -o release.tar.gz
echo 'a6e6f0eb5affcd13b730fcd04acc0537c9260ef03eee0b510af2c35255c4273d  release.tar.gz' | sha256sum -c -
tar -xzf release.tar.gz
mapfile -t bins < <(find . -type f -path '*/x86_64/minisign')
test "${#bins[@]}" = 1
install -m 755 "${bins[0]}" "$dir/minisign"
"$dir/minisign" -v
echo "$dir" >> "$GITHUB_PATH"
