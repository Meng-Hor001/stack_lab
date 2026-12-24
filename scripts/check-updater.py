"""Sign tiny synthetic release fixtures with an ephemeral key. No network or installation."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile

signer = runpy.run_path(str(Path(__file__).with_name("sign-updates.py")))
current = json.loads((signer["ROOT"] / "package.json").read_text())["version"]
major, minor, patch = current.split(".")
version = f"{major}.{minor}.{int(patch) + 1}"
with tempfile.TemporaryDirectory() as tmp:
    out = Path(tmp)
    key = out / "test.key"
    os.environ.pop("TAURI_SIGNING_PRIVATE_KEY", None)
    os.environ["TAURI_SIGNING_PRIVATE_KEY_PASSWORD"] = ""
    os.environ["TAURI_SIGNING_PRIVATE_KEY_PATH"] = str(key)
    subprocess.run([signer["CLI"], "signer", "generate", "--ci", "-w", key],
                   check=True, stdout=subprocess.DEVNULL)
    for filename in [f"StackLab_{version}_x64-setup.exe", f"StackLab_{version}_amd64.AppImage",
                     f"StackLab_{version}_amd64.deb", f"StackLab-{version}-mac-universal.app.tar.gz",
                     f"stacklab-{version}-1-x86_64.pkg.tar.zst"]:
        (out / filename).write_text("synthetic " + filename)
    signer["sign"](out, version, "Synthetic release", (out / "test.key.pub").read_text().strip())
    feed = json.loads((out / "updates.json").read_text())
    assert feed["version"] == version
    targets = feed["platforms"]
    assert set(targets) == {"linux-x86_64-deb", "linux-x86_64-appimage", "linux-x86_64-pacman", "windows-x86_64-nsis",
                            "darwin-x86_64-app", "darwin-aarch64-app"}
    assert targets["darwin-x86_64-app"] == targets["darwin-aarch64-app"]
    for entry in targets.values():
        assert entry["url"].startswith(f"https://github.com/Meng-Hor001/stack_lab/releases/download/v{version}/")
        signature = out / (entry["url"].split("/")[-1] + ".sig")
        if entry is targets["linux-x86_64-pacman"]:
            assert entry["signature"] and not signature.exists()
        else:
            assert entry["signature"] == signature.read_text().strip()
    # Installed copies up to 1.25.0 get the same packages through the bridge.
    old = out / "bridge"
    old.mkdir()
    signer["bridge"](out, old, version, (out / "test.key.pub").read_text().strip())
    offer = json.loads((old / "latest.json").read_text())
    assert offer["version"] == signer["BRIDGE"] == "1.26.0" and set(offer["platforms"]) == set(targets)
    for target, entry in offer["platforms"].items():
        assert entry["url"].startswith("https://github.com/Meng-Hor001/stack_lab/releases/download/v1.26.0/")
        assert (old / entry["url"].split("/")[-1]).read_bytes() == (out / targets[target]["url"].split("/")[-1]).read_bytes()
    print("Verified five version-bound signatures and six update targets.")
    (old / "test.key.pub").write_text((out / "test.key.pub").read_text())
    for fixture, name in ((out, "updates.json"), (old, "latest.json")):
        subprocess.run(["cargo", "test", "--locked", "--offline", "--workspace",
                        "adapters::updates::signed_feed", "--", "--ignored", "--exact"],
                       env=dict(os.environ, STACKLAB_UPDATE_FIXTURE=str(fixture), STACKLAB_UPDATE_FEED=name), check=True)
