"""Produce a CycloneDX component inventory of both locked dependency sets."""
import json
from pathlib import Path
import re
import tomllib
from urllib.parse import quote

root = Path(__file__).resolve().parents[1]
components = {}


def add(kind, name, version, checksum=None):
    purl = f"pkg:{kind}/{quote(name, safe='/')}@{quote(version, safe='')}"
    item = dict(type="library", name=name, version=version, purl=purl)
    if checksum:
        item["hashes"] = [{"alg": "SHA-256", "content": checksum}]
    components[purl] = item


for package in tomllib.loads((root / "Cargo.lock").read_text())["package"]:
    if "source" in package:
        add("cargo", package["name"], package["version"], package.get("checksum"))

# pnpm 9 lockfile package keys have no peer suffixes (those appear under snapshots).
lock = (root / "pnpm-lock.yaml").read_text()
if not lock.startswith("lockfileVersion: '9.0'"):
    raise ValueError("Review pnpm lockfile format")
packages = lock.split("\npackages:\n", 1)[1].split("\nsnapshots:\n", 1)[0]
for line in packages.splitlines():
    if re.match(r"^  \S", line):
        if not line.endswith(":"):
            raise ValueError("Unexpected pnpm package key")
        name, sep, version = line.strip()[:-1].strip("'").rpartition("@")
        if not sep or not name or not version:
            raise ValueError("Unrecognized dependency")
        add("npm", name, version)

for ecosystem in ["npm", "cargo"]:
    if not any(key.startswith("pkg:" + ecosystem + "/") for key in components):
        raise ValueError(f"No {ecosystem} dependencies")
app = json.loads((root / "package.json").read_text())
print(json.dumps({
    "bomFormat": "CycloneDX", "specVersion": "1.5", "version": 1,
    "metadata": {"component": {"type": "application", "name": "StackLab", "version": app["version"]}},
    "components": [components[key] for key in sorted(components)],
}, indent=2))
