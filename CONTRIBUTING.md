# Contributing to StackLab

Read the [community guidelines](CODE_OF_CONDUCT.md). Use [bug reports and feature requests](https://github.com/Meng-Hor001/stack_lab/issues/new/choose) for public feedback. For sensitive concerns follow [SECURITY.md](SECURITY.md). StackLab accepts contributions under the [Apache License 2.0](LICENSE). Submit only work you have permission to contribute. Fork the repository, create a branch from `Main` and open a pull request against `Main` with your test results.

## Try the demo

Install Node 22.13+ and pnpm 10. From the repository root run `pnpm install --frozen-lockfile` and `pnpm dev:web`. Visit [the isolated demo](http://127.0.0.1:1420/?demo=1). No engine is required. Open API client → Health check → Send. The sample response should show HTTP 200.

## Where to start

| Area | Source | Verification |
| --- | --- | --- |
| Screens and controls | `frontend/src/screens`, `frontend/src/components` | Demo and `pnpm test:web` |
| Request and collection rules | `frontend/src/domain` | `node --experimental-strip-types --test frontend/tests/api-library.mjs` |
| Desktop bridge | `frontend/src/ipc`, `backend/src-tauri/src/commands` | Rust tests and desktop smoke checks |
| Runtime adapters | `backend/src-tauri/src/adapters`, `backend/engine` | Unit tests and disposable fixtures |

## Full verification

Use Node 22.13 or newer, pnpm 10, stable Rust and the Tauri 2 prerequisites for the target platform. See [Build from source](docs/guide.md#build-from-source) for platform notes. Use the committed lockfiles.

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
