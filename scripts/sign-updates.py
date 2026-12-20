"""Sign the exact release assets and generate Tauri's static GitHub update feed."""
from base64 import b64decode
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "node_modules/.bin/tauri"


def sign(directory, version, notes, public_key):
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
    (directory / "latest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    out, version, notes = sys.argv[1:]
    config = json.loads((ROOT / "backend/src-tauri/tauri.conf.json").read_text())
    sign(Path(out), version, Path(notes).read_text(), config["plugins"]["updater"]["pubkey"])
