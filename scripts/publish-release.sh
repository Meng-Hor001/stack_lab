#!/usr/bin/env bash
set -euo pipefail
version=${1:?Expected version}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
notes="docs/releases/v$version.md"
test -s "$notes"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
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
python3 scripts/sign-updates.py "$out" "$version" "$notes"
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
git push origin "HEAD:refs/tags/$tag"
flags=()
if [[ $version == 0.9.* ]]; then flags+=(--prerelease --latest=false); fi
gh release create "$tag" "${flags[@]:---latest}" --verify-tag --title "StackLab $tag" --notes-file "$notes" "${assets[@]}"
