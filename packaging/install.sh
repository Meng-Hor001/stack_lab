#!/bin/sh
# Installs or updates StackLab on Linux and macOS.
#   curl -fsSL https://github.com/Meng-Hor001/stack_lab/releases/latest/download/install.sh | sh
# Options: --version 0.1.0 picks a release. --appimage installs for this user without sudo on Linux.
set -eu

releases=https://github.com/Meng-Hor001/stack_lab/releases
work=
stage=

say() { printf '%s\n' "$*"; }
fail() { printf 'StackLab was not installed. %s\n' "$*" >&2; exit 1; }
cleanup() {
  [ -z "$work" ] || rm -rf "$work"
  [ -z "$stage" ] || rm -rf "$stage"
}
has() { command -v "$1" >/dev/null 2>&1; }

fetch() { curl -fL --proto '=https' --proto-redir '=https' --retry 2 --connect-timeout 15 "$@"; }

as_root() {
  if [ "$(id -u)" = 0 ]; then "$@"
  elif has sudo; then sudo "$@"
  else fail "Installing a system package needs sudo. Run again with --appimage to install for this user only."
  fi
}

digest() {
  if has sha256sum; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1
}

# Downloads one release file and stops unless it matches SHA256SUMS.
download() {
  expected=$(awk -v name="$1" '$2 == name { print $1 }' "$work/SHA256SUMS")
  [ "${#expected}" = 64 ] || fail "Release $version has no $1."
  say "Downloading StackLab $version"
  if [ -t 2 ]; then bar=-#; else bar=-sS; fi
  fetch "$bar" -o "$work/$1" "$releases/download/v$version/$1" || fail "The download did not finish. Check your connection and try again."
  [ "$(digest "$work/$1")" = "$expected" ] || fail "The download does not match its published SHA-256. Nothing was changed."
}

install_mac() {
  if pgrep -x stacklab >/dev/null 2>&1; then fail "Quit StackLab first, then run this again."; fi
  file=StackLab-$version-mac-universal.app.tar.gz
  download "$file"
  apps=/Applications
  if [ ! -w "$apps" ]; then apps=$HOME/Applications; mkdir -p "$apps"; fi
  # Staged beside the final place, so the last step is a rename.
  stage=$(mktemp -d "$apps/.stacklab-install.XXXXXX")
  tar -xzf "$work/$file" -C "$stage" || fail "The app could not be unpacked."
  codesign --verify --deep --strict "$stage/StackLab.app" || fail "The app's signature is damaged."
  if [ -e "$apps/StackLab.app" ]; then mv "$apps/StackLab.app" "$stage/previous.app"; fi
  if ! mv "$stage/StackLab.app" "$apps/StackLab.app"; then
    if [ -e "$stage/previous.app" ]; then mv "$stage/previous.app" "$apps/StackLab.app"; fi
    fail "The app could not be moved to $apps."
  fi
  say "Installed StackLab $version in $apps. Open it from Launchpad or run: open '$apps/StackLab.app'"
}

install_appimage() {
  file=StackLab_${version}_amd64.AppImage
  download "$file"
  data=${XDG_DATA_HOME:-$HOME/.local/share}
  bin=$HOME/.local/bin
  app=$bin/StackLab.AppImage
  mkdir -p "$bin" "$data/applications" "$data/icons"
  chmod 755 "$work/$file"
  # Copied beside the final place, so a running copy is replaced safely.
  stage=$(mktemp -d "$bin/.stacklab-install.XXXXXX")
  cp "$work/$file" "$stage/app"
  mv -f "$stage/app" "$app"
  icon=stacklab
  if (cd "$work" && "$app" --appimage-extract usr/share/icons/hicolor/128x128/apps/stacklab.png >/dev/null 2>&1) &&
    cp "$work/squashfs-root/usr/share/icons/hicolor/128x128/apps/stacklab.png" "$data/icons/stacklab.png" 2>/dev/null
  then icon=$data/icons/stacklab.png; fi
  cat > "$data/applications/stacklab.desktop" <<ENTRY
[Desktop Entry]
Type=Application
Name=StackLab
Comment=Manage local containers
Exec="$app"
Icon=$icon
Terminal=false
Categories=Development;
StartupWMClass=stacklab
ENTRY
  say "Installed StackLab $version for this user. Open it from your app menu or run: $app"
  if ! has fusermount && ! has fusermount3; then
    say "This system has no FUSE, which AppImages need. Install the fuse package if StackLab does not open."
  fi
}

install_linux() {
  [ "$(uname -m)" = x86_64 ] || fail "Linux builds are for x86-64 only. This computer is $(uname -m)."
  if [ "$appimage" = yes ]; then
    install_appimage
  elif has apt-get && has dpkg; then
    file=StackLab_${version}_amd64.deb
    download "$file"
    # apt reads the package as its own user.
    chmod 755 "$work"
    chmod 644 "$work/$file"
    say "Installing with apt. You may be asked for your password."
    as_root apt-get install -y --allow-downgrades "$work/$file" ||
      fail "apt could not install it. Run 'sudo apt update' and try again. StackLab needs Ubuntu 22.04, Debian 12 or newer."
    say "Installed StackLab $version. Open it from your app menu or run: stacklab"
  elif has pacman && [ -d /var/lib/pacman ]; then
    file=stacklab-$version-1-x86_64.pkg.tar.zst
    download "$file"
    say "Installing with pacman. You may be asked for your password."
    as_root pacman -U --noconfirm "$work/$file" ||
      fail "pacman could not install it. Update your system with 'sudo pacman -Syu' and try again."
    say "Installed StackLab $version. Open it from your app menu or run: stacklab"
  else
    install_appimage
  fi
}

main() {
  version=${STACKLAB_VERSION:-}
  appimage=no
  while [ $# -gt 0 ]; do
    case $1 in
      --version) [ $# -ge 2 ] || fail "Add a version after --version."; version=$2; shift ;;
      --appimage) appimage=yes ;;
      *) fail "Unknown option $1. Use --version or --appimage." ;;
    esac
    shift
  done
  version=${version#v}
  has curl || fail "Install curl first."
  has sha256sum || has shasum || fail "Install sha256sum first."
  system=$(uname -s)
  case $system in
    Linux) ;;
    Darwin) [ "$appimage" = no ] || fail "--appimage is for Linux." ;;
    *) fail "This script supports Linux and macOS. On Windows, use install.ps1." ;;
  esac
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP
  work=$(mktemp -d)
  if [ -n "$version" ]; then from=$releases/download/v$version; else from=$releases/latest/download; fi
  if [ -n "$version" ] && ! printf '%s\n' "$version" | grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+'; then
    fail "Use a version such as 0.1.0."
  fi
  fetch -sS -o "$work/SHA256SUMS" "$from/SHA256SUMS" || fail "The release could not be found. Check your connection and the version."
  found=$(sed -nE 's/^[0-9a-f]{64}  StackLab_([0-9]+\.[0-9]+\.[0-9]+)_amd64\.deb$/\1/p' "$work/SHA256SUMS")
  [ -n "$found" ] || fail "The release list could not be read."
  [ -z "$version" ] || [ "$version" = "$found" ] || fail "The release list is for another version."
  version=$found
  if [ "$system" = Darwin ]; then install_mac; else install_linux; fi
}

# Everything runs from here, so a partly downloaded script does nothing.
main "$@"
