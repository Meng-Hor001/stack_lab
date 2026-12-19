# Contributing to StackLab

The repository owner still needs to confirm the project license and private reporting contact before external contributions open. Read [SECURITY.md](SECURITY.md) before submitting a report.

Use Node 22.13 or newer, pnpm 10, stable Rust and the Tauri 2 prerequisites for the target platform. See [README.md](README.md) for platform notes. Use the committed lockfiles.

```sh
pnpm install --frozen-lockfile
pnpm test:web
pnpm build:web
cargo fmt --all -- --check
cargo clippy --workspace --locked --all-targets -- -D warnings
cargo test --workspace --locked
pnpm build
```

For a simulated browser session, start `pnpm dev:web` and append `?demo=1` to the local URL. Use `pnpm dev` separately for native work.

Keep a change focused on a user outcome. Identify the affected acceptance checks, tested OS and CPU, local engine, screenshots with synthetic data and any unverified paths. Include a regression test. Keep IPC calls in the typed client. Validate every desktop command in Rust. Avoid introducing retries on writes.

Use a disposable engine for live fixtures. Review each ignored test individually. Never run the complete ignored suite against a personal or shared engine. Keep release signing material and production credentials out of development environments.
