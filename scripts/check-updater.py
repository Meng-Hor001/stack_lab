"""Sign tiny synthetic release fixtures with an ephemeral key. No network or installation."""
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile

signer = runpy.run_path(str(Path(__file__).with_name("sign-updates.py")))
version = "1.9.1"
with tempfile.TemporaryDirectory() as tmp:
    out = Path(tmp)
    key = out / "test.key"
    os.environ.pop("TAURI_SIGNING_PRIVATE_KEY", None)
    os.environ["TAURI_SIGNING_PRIVATE_KEY_PASSWORD"] = ""
    os.environ["TAURI_SIGNING_PRIVATE_KEY_PATH"] = str(key)
    subprocess.run([signer["CLI"], "signer", "generate", "--ci", "-w", key],
                   check=True, stdout=subprocess.DEVNULL)
    for filename in ["StackLab_1.9.1_x64-setup.exe", "StackLab_1.9.1_amd64.AppImage",
                     "StackLab_1.9.1_amd64.deb", "StackLab-1.9.1-mac-universal.app.tar.gz"]:
        (out / filename).write_text("synthetic " + filename)
    signer["sign"](out, version, "Synthetic release", (out / "test.key.pub").read_text().strip())
    feed = json.loads((out / "latest.json").read_text())
    assert feed["version"] == version
    targets = feed["platforms"]
    assert set(targets) == {"linux-x86_64-deb", "linux-x86_64-appimage", "windows-x86_64-nsis",
                            "darwin-x86_64-app", "darwin-aarch64-app"}
    assert targets["darwin-x86_64-app"] == targets["darwin-aarch64-app"]
    for entry in targets.values():
        assert entry["url"].startswith("https://github.com/Meng-Hor001/stack_lab/releases/download/v1.9.1/")
        assert entry["signature"] == (out / (entry["url"].split("/")[-1]+".sig")).read_text().strip()
    print("Verified four version-bound signatures and five update targets.")
    subprocess.run(["cargo", "test", "--locked", "--offline", "--workspace",
                    "adapters::updates::signed_feed", "--", "--ignored", "--exact"],
                   env=dict(os.environ, STACKLAB_UPDATE_FIXTURE=tmp), check=True)
