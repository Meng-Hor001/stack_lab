# Signed desktop updates

StackLab 1.8.1 and earlier require a manual install of the first signed release. From v1.14.0 the app contacts GitHub for a stable release at startup and every six hours, and shows a card in the sidebar when one is available. Turn this off with **About → Check for updates automatically**. Versions 1.9.0 and 1.9.1 check at startup only if the user opted in. The app shows notes and downloads only on request. On a successful signature and version check it asks for confirmation before installing and restarting. Save work first. Cancel discards the download. If a signed update check fails, select **Retry update check** in About. Development builds, installations without a public key and unsupported packages use manual Downloads.

| Installation | Update package |
| --- | --- |
| Windows x64 NSIS | Setup executable |
| macOS Intel or Apple silicon | Universal application archive |
| Linux x64 AppImage | AppImage at the current writable location |
| Linux x64 Debian | DEB with administrator approval |
| Arch Linux package, v1.14.0 or later | Signed package installed by pacman with administrator approval |

## One-time setup for maintainers

Use a trusted workstation with pnpm 10, Node 22, Python 3 and GitHub CLI. Review the release workflow and restrict who can edit it. Install dependencies with `pnpm install --frozen-lockfile`. Run `bash scripts/setup-updater.sh --local` to create an owner-only private key in `~/.tauri/stacklab.key` and embed the public key in `backend/src-tauri/tauri.conf.json`. The script refuses to replace an existing public key. The key file is unencrypted for noninteractive signing. Keep it on encrypted storage, make a protected offline backup, and never put the private file in Git or a chat.

Run `bash scripts/setup-updater.sh --github` with repository administrator access to send the private key to GitHub Actions via standard input. This also handles initial generation if needed. It refuses to overwrite existing secrets. Commit only the public configuration. GitHub does not return stored secrets for backup.

Alternatively use a private GitHub Codespace with access to this checkout. Run the local setup command in that environment and back up the private key securely **before** deleting the Codespace. Use the GitHub CLI command above if your Codespace has permission to manage Actions secrets. Otherwise use the repository's **Settings → Secrets and variables → Actions → New repository secret**. Set `TAURI_SIGNING_PRIVATE_KEY` to the entire private key file content. For a pre-existing password-protected Tauri key also set `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` and place its matching public key in the config. Do not generate a fresh key per release. Losing the key prevents existing clients from accepting subsequent signatures.

## Restarted version numbers

Version numbers restarted at 0.1.0 after 1.25.0. Installed copies up to 1.25.0 read `latest.json` and accept only higher versions. The v1.26.0 release offers them the 0.1.0 packages, signed as 1.26.0. Copies from 0.1.0 onward read `updates.json`. Keep the v1.26.0 release and its tag. Each later release copies its `latest.json`, so old copies move to 0.1.0 first and then update normally.

## Release verification

Install minisign and run `python3 scripts/check-updater.py`. It exercises the locked Tauri CLI with a throwaway key, five synthetic packages and six update targets. The release job signs the final installers and macOS application archive using the exact app version. It verifies every signature against the configured public key before writing `updates.json`, checksums and the GitHub tag. Missing keys or mismatched artifacts block publication. This process is separate from Windows Authenticode and Apple notarization.

Before publishing, exercise two successive signed builds on disposable machines. Verify that cancellation leaves the initial build and workspace intact, the signed upgrade reopens the workspace, and a mismatched package fails verification. Test Debian privilege cancellation and AppImage write permissions. Do not run an upgrade against a working profile during development.

References — [Tauri updater](https://v2.tauri.app/plugin/updater/) and [GitHub Actions secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets).
