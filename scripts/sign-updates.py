"""Sign the exact release assets and generate Tauri's static GitHub update feeds.

Version numbers restarted at 0.1.0 after 1.25.0. Installed copies up to 1.25.0 read latest.json and
only accept a higher version, so the bridge release offers them the 0.1.0 packages as 1.26.0.
Later copies read updates.json. Every release must keep publishing the bridge's latest.json.
"""
from base64 import b64decode
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "node_modules/.bin/tauri"
BRIDGE = "1.26.0"


def bridge(directory, target, version, public_key):
    """Offers this release's packages to installed copies that only accept versions above 1.25.0."""
    for name in (f"StackLab_{version}_x64-setup.exe", f"StackLab_{version}_amd64.AppImage", f"StackLab_{version}_amd64.deb",
                 f"stacklab-{version}-1-x86_64.pkg.tar.zst", f"StackLab-{version}-mac-universal.app.tar.gz"):
        shutil.copyfile(directory / name, target / name.replace(version, BRIDGE, 1))
    notes = (f"This update installs StackLab {version}. Version numbers restart at {version}, which is newer than 1.25.0. "
             "It brings new Containers, Settings and API client screens. Your workspaces and containers stay in place.")
    sign(target, BRIDGE, notes, public_key, "latest.json")


def sign(directory, version, notes, public_key, feed="updates.json"):
    if not re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", version):
        raise ValueError("Expected a stable release version")
    if not public_key or not (os.getenv("TAURI_SIGNING_PRIVATE_KEY") or os.getenv("TAURI_SIGNING_PRIVATE_KEY_PATH")):
        raise ValueError("Configure the updater public key and release signing secret first")
    files = {
        f"StackLab_{version}_x64-setup.exe": ["windows-x86_64-nsis"],
        f"StackLab_{version}_amd64.AppImage": ["linux-x86_64-appimage"],
        f"StackLab_{version}_amd64.deb": ["linux-x86_64-deb"],
        f"stacklab-{version}-1-x86_64.pkg.tar.zst": ["linux-x86_64-pacman"],
        f"StackLab-{version}-mac-universal.app.tar.gz": ["darwin-aarch64-app", "darwin-x86_64-app"],
    }
    platforms = {}
    with tempfile.TemporaryDirectory() as tmp:
        key = Path(tmp) / "updater.pub"
        key.write_bytes(b64decode(public_key, validate=True))
        for filename, targets in files.items():
            asset = directory / filename
            if not asset.is_file() or asset.is_symlink() or not asset.stat().st_size:
                raise ValueError(f"Missing update asset {filename}")
            subprocess.run([CLI, "signer", "sign", "--app-version", version, asset],
                           check=True, stdout=subprocess.DEVNULL)
            encoded = Path(str(asset) + ".sig").read_text().strip()
            signature = Path(tmp) / "signature"
            signature.write_bytes(b64decode(encoded, validate=True))
            subprocess.run(["minisign", "-Vm", asset, "-p", key, "-x", signature], check=True,
                           env={"PATH": os.environ["PATH"]})
            comment = signature.read_text().splitlines()[2]
            if "version:" + version not in comment.split("\t"):
                raise ValueError("Signature is missing the release version")
            if filename.endswith(".pkg.tar.zst"):
                # pacman reads a neighbouring .sig as PGP and would reject a manual install.
                Path(str(asset) + ".sig").unlink()
            for target in targets:
                platforms[target] = {
                    "url": f"https://github.com/Meng-Hor001/stack_lab/releases/download/v{version}/{filename}",
                    "signature": encoded,
                }
    manifest = {"version": version, "notes": notes, "platforms": platforms}
    (directory / feed).write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    out, version, notes, *old = sys.argv[1:]
    config = json.loads((ROOT / "backend/src-tauri/tauri.conf.json").read_text())
    public = config["plugins"]["updater"]["pubkey"]
    sign(Path(out), version, Path(notes).read_text(), public)
    if old:
        bridge(Path(out), Path(old[0]), version, public)
