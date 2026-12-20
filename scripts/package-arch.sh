#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp LICENSE frontend/src/fonts/LICENSE-ibm-plex-*.txt packaging/arch/{PKGBUILD,stacklab.desktop} backend/src-tauri/icons/icon.png target/release/stacklab "$stage/"
desktop-file-validate "$stage/stacklab.desktop"
if [[ ${1:-} == --container ]]; then
  docker run --rm -v "$stage:/input:ro" archlinux:base bash -euc '
    pacman -Syu --needed --noconfirm base-devel >&2
    mkdir /build
    cp /input/* /build/
    chown -R nobody /build
    cd /build
    runuser -u nobody -- env HOME=/build makepkg -d --noconfirm >&2
    cat stacklab-*.pkg.tar.zst
  ' > "$stage/package.zst"
  version=$(sed -n 's/^pkgver=//p' "$stage/PKGBUILD")
  mv "$stage/package.zst" "$stage/stacklab-$version-1-x86_64.pkg.tar.zst"
else
  (cd "$stage" && makepkg -d --noconfirm)
fi
package=("$stage"/stacklab-*.pkg.tar.zst)
bsdtar -tf "${package[0]}" > "$stage/manifest"
for file in usr/bin/stacklab usr/share/applications/stacklab.desktop usr/share/icons/hicolor/128x128/apps/stacklab.png; do
  grep -Fxq "$file" "$stage/manifest"
done
mkdir -p dist
cp "${package[0]}" dist/
(cd dist && sha256sum "$(basename "${package[0]}")" > "$(basename "${package[0]}").sha256")
