#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $(uname -s) != Darwin ]]; then
  echo 'Build the DMG on macOS or run the Desktop builds workflow on GitHub.' >&2
  exit 1
fi
for tool in xcrun rustup cargo node pnpm; do
  command -v "$tool" >/dev/null || { echo "Missing $tool. See Build for Mac in docs/guide.md." >&2; exit 1; }
done
xcrun --sdk macosx --show-sdk-path >/dev/null
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm install --frozen-lockfile
pnpm test:web
pnpm build:web
cargo test --workspace --locked
export APPLE_SIGNING_IDENTITY="${APPLE_SIGNING_IDENTITY:--}"
export CARGO_TARGET_DIR="$PWD/target"
# Smaller app. Only here, because the Linux and Windows bundlers look for a marker in the unstripped program.
export CARGO_PROFILE_RELEASE_OPT_LEVEL=s CARGO_PROFILE_RELEASE_LTO=true
export CARGO_PROFILE_RELEASE_CODEGEN_UNITS=1 CARGO_PROFILE_RELEASE_STRIP=true
pnpm bundle --target universal-apple-darwin --bundles app,dmg
bundle="$CARGO_TARGET_DIR/universal-apple-darwin/release/bundle"
app="$bundle/macos/StackLab.app"
lipo "$app/Contents/MacOS/stacklab" -verify_arch arm64 x86_64
codesign --verify --deep --strict "$app"
shopt -s nullglob
images=("$bundle"/dmg/StackLab_*.dmg)
if [[ ${#images[@]} != 1 ]]; then
  echo "Expected one StackLab DMG in $bundle/dmg. Move older builds out and retry." >&2
  exit 1
fi
hdiutil verify "${images[0]}"
mkdir -p dist
# The updater installs a signed application archive, while manual installs use the DMG.
COPYFILE_DISABLE=1 tar -czf dist/StackLab-mac-universal.app.tar.gz -C "$bundle/macos" StackLab.app
cp "${images[0]}" dist/StackLab-mac-universal.dmg
(cd dist && shasum -a 256 StackLab-mac-universal.dmg > StackLab-mac-universal.dmg.sha256)
echo "Verified $PWD/dist/StackLab-mac-universal.dmg"
