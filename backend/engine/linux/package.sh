#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
cargo build --offline --release --locked
out="target/release/stacklab-linux-$(uname -m)"
mkdir -p "$out"
install -m 644 ../../LICENSE "$out/LICENSE"
install -m 755 target/release/stacklab-engine linux/activate.sh linux/socket-config.sh "$out/"
tar -C target/release -czf "$out.tar.gz" "$(basename "$out")"
echo "$PWD/$out.tar.gz"
