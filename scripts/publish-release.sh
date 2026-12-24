#!/usr/bin/env bash
set -euo pipefail
version=${1:?Expected version}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
notes="docs/releases/v$version.md"
test -s "$notes"
out=$(mktemp -d)
old=$(mktemp -d)
trap 'rm -rf "$out" "$old"' EXIT
# Copies up to 1.25.0 update through this release. See scripts/sign-updates.py.
bridge=v1.26.0
for suffix in deb AppImage pkg.tar.zst exe dmg; do
  mapfile -d '' files < <(find downloads -type f -name "*.$suffix" -print0)
  if (( ${#files[@]} != 1 )) || [[ ! -s ${files[0]} ]]; then
    echo "Expected one nonempty $suffix installer." >&2
    exit 1
  fi
  file=${files[0]}
  if [[ $suffix == dmg ]]; then
    (cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256")
    cp "$file" "$out/StackLab-$version-mac-universal.dmg"
  else
    [[ $(basename "$file") == *"$version"* ]]
    cp "$file" "$out/"
  fi
done
test -s downloads/StackLab-dependencies/stacklab.cdx.json
cp downloads/StackLab-dependencies/stacklab.cdx.json "$out/StackLab-$version.cdx.json"
cp downloads/StackLab-mac-universal/StackLab-mac-universal.app.tar.gz "$out/StackLab-$version-mac-universal.app.tar.gz"
cp packaging/install.sh packaging/install.ps1 "$out/"
if gh release view "$bridge" --json tagName >/dev/null 2>&1; then
  python3 scripts/sign-updates.py "$out" "$version" "$notes"
  gh release download "$bridge" --pattern latest.json --dir "$out"
  new_bridge=
else
  # Only the first renumbered release may create it. A failed lookup must not replace the bridge.
  [[ $version == 0.1.0 ]] || { echo "Cannot read the $bridge release." >&2; exit 1; }
  python3 scripts/sign-updates.py "$out" "$version" "$notes" "$old"
  cp "$old/latest.json" "$out/"
  (cd "$old" && sha256sum -- * > SHA256SUMS && sha256sum -c SHA256SUMS)
  new_bridge=yes
fi
unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD
(cd "$out" && sha256sum -- * > SHA256SUMS && sha256sum -c SHA256SUMS)
if [[ ${2:-} == --check ]]; then exit 0; fi
# Keep publication links out of the signed update feed and release assets.
assets=("$out"/*)
cp "$notes" "$out/release-notes.md"
notes="$out/release-notes.md"
policy_base="https://github.com/Meng-Hor001/stack_lab/blob/Main"
grep -Fq "$policy_base/CODE_SIGNING.md" "$notes" ||
  printf '\n[Code signing policy](%s/CODE_SIGNING.md)\n' "$policy_base" >> "$notes"
grep -Fq "$policy_base/PRIVACY.md" "$notes" ||
  printf '\n[Privacy policy](%s/PRIVACY.md)\n' "$policy_base" >> "$notes"
tag="v$version"
# The bridge goes first, so latest.json never points at missing files.
if [[ $new_bridge ]]; then
  git push origin "HEAD:refs/tags/$bridge"
  gh release create "$bridge" --latest=false --verify-tag --title "StackLab $tag for copies up to v1.25.0" --notes "This is StackLab $version, packaged so that StackLab 1.25.0 and older can update to it. For a new installation, use [$tag](https://github.com/Meng-Hor001/stack_lab/releases/tag/$tag)." "$old"/*
fi
git push origin "HEAD:refs/tags/$tag"
flags=()
if [[ $version == 0.9.* ]]; then flags+=(--prerelease --latest=false); fi
gh release create "$tag" "${flags[@]:---latest}" --verify-tag --title "StackLab $tag" --notes-file "$notes" "${assets[@]}"
