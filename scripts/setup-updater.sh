#!/usr/bin/env bash
# Run once on a trusted workstation after pnpm install --frozen-lockfile.
set -euo pipefail
set +x
umask 077
cd "$(dirname "$0")/.."
repo=Meng-Hor001/stack_lab
key="$HOME/.tauri/stacklab.key"
config=backend/src-tauri/tauri.conf.json
if [[ ${1:-} != --local && ${1:-} != --github ]]; then
  echo 'Use --local to generate the key, or --github to also configure release signing.' >&2
  exit 2
fi
if [[ $1 == --github ]]; then
  names=$(gh secret list --repo "$repo" --json name --jq '.[].name')
  if grep -Eq '^TAURI_SIGNING_PRIVATE_KEY(_PASSWORD)?$' <<<"$names"; then
    echo "Refusing to replace existing GitHub signing secrets." >&2
    exit 1
  fi
fi
if [[ ! -e $key && ! -e $key.pub ]]; then
  python3 -c 'import json,sys; sys.exit("Already configured. Restore the original private key.") if json.load(open(sys.argv[1]))["plugins"]["updater"]["pubkey"] else None' "$config"
  mkdir -p "$HOME/.tauri"
  node_modules/.bin/tauri signer generate --ci --write-keys "$key" >/dev/null
fi
[[ -s $key && -s $key.pub ]] || { echo "Incomplete keypair. Restore from backup." >&2; exit 1; }
chmod 600 "$key"
python3 - "$key.pub" "$config" <<'PY'
from pathlib import Path
import json,sys
pub = Path(sys.argv[1]).read_text().strip()
path = Path(sys.argv[2])
raw = path.read_text()
old = json.loads(raw)["plugins"]["updater"]["pubkey"]
if old and old != pub:
    raise SystemExit("Configured key differs. Restore the original signing key.")
if not old:
    raw = raw.replace('"pubkey": ""', '"pubkey": ' + json.dumps(pub), 1)
    if json.loads(raw)["plugins"]["updater"]["pubkey"] != pub:
        raise SystemExit("Could not set public key")
    path.write_text(raw)
PY
if [[ $1 == --github ]]; then
  gh secret set TAURI_SIGNING_PRIVATE_KEY --repo "$repo" < "$key"
fi
echo "Public key configured. Back up $key securely outside the repository."
