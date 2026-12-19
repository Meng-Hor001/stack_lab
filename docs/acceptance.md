# StackLab desktop acceptance record

Checked on Arch Linux x86-64 on 19 December 2026 from a working tree.
The checks below exercise components and adapters. Installed packages still
need a complete run for each advertised OS and CPU.

| Check | Evidence available | Remaining package exercise |
| --- | --- | --- |
| A01 | Simulated desktop routing test blocks live API, history and runtime calls | Launch offline, switch back to a live daemon |
| A02 | Disposable lifecycle harness in CI | Verify all lifecycle changes and original inventory on each target |
| A03 | FastAPI schema, order 1 and missing order passed through the Rust HTTP adapter on ports 18080 and 18081. Blank parameter validation has frontend coverage | Repeat from the installed OpenAPI and manual editors |
| A04 | Synthetic queue flood, byte cap and 50 subscription replacements passed | Run a 30-minute live flood with pause, filter, reconnect and unsupported drivers |
| A05 | Recreated the same named service on 18081 and rejected the previous full ID. Unit tests cover origin and binding mismatches | Verify credential withholding against a second server through the UI |
| A06 | SQLite history, migration and recovery tests passed. A private Linux Secret Service round trip passed. The normal desktop had no active provider | Test locked and unlocked stores, backups and restoration on each platform |
| A07 | Local OpenAPI reference bounds and malformed inputs have automated coverage | Verify invalid TLS and cross-origin redirects with two live endpoints |
| A08 | Binary, truncation, cancellation and loopback POST returning 404 have automated coverage | Cancel a slow server write and inspect server-side effects |
| A09 | Scoped cancellation, exact request-ID filtering and stale subscription tests passed | Run concurrent requests while disconnecting the live engine |
| A10 | Build and package workflows exist | Clean install, upgrade and uninstall on all target machines |

## Reproduce the orders check

Build the image on the same local engine selected for the test. On Linux,
use a disposable Docker daemon with ports 18080 and 18081 free.

```sh
docker --host unix:///var/run/docker.sock build -t stacklab-orders:check fixtures/orders-api
STACKLAB_TEST_ENGINE=local bash scripts/check-orders.sh stacklab-orders:check
```

For StackLab Engine, use the socket at
`unix://$XDG_RUNTIME_DIR/stacklab-runtime/docker.sock` and select
`STACKLAB_TEST_ENGINE=native`. The script uses a unique name and label,
removes only its matching test containers and checks the original container IDs.
The image remains available for interactive tests.

## Release evidence still required

Record OS build, CPU, WebView, engine version, commit and artifact checksum
for each run. Cover Arch and Ubuntu x64, macOS Apple Silicon and Windows 11
x64. Keep preview status pending until each candidate passes A01–A10.
Measure cold start, filtering, idle resources and 100-container inventory.
The five-developer pilot, signing, notarization, dependency review and SBOM
also remain open.

## Container management follow-up

On Arch Linux, the live management test ran twice against StackLab Engine.
It added a local tag, created a stopped duplicate, connected and disconnected
a running Alpine container from a new bridge, sampled metrics before and after
restart and checked for inventory events. The second run verified the start
time associated with each metrics sample. Both runs removed the temporary
resources. Final counts matched the original eight stopped containers and
seven images after removing the downloaded test image.

To repeat on a disposable local Docker engine with `alpine:3.21` available:

```sh
STACKLAB_TEST_ENGINE=local cargo test --locked --offline --workspace adapters::inventory::actions::live_management -- --ignored --exact --nocapture
```

Use `STACKLAB_TEST_ENGINE=native` for StackLab Engine. The installed desktop
still needs manual checks for reconnect, keyboard navigation and confirmations
on each supported platform.

### Advanced container settings

- Create a stopped Alpine container with TCP and UDP on the same loopback
  host port, 0.5 CPU, 128 MiB, on-failure with three retries, working directory
  `/tmp`, entrypoint `/bin/sleep` and argument `90`. Confirm duplicate TCP
  bindings are rejected. Start it and inspect both bindings and limits.
- In **Resource limits and restart**, cancel an update and confirm settings
  are unchanged. Apply 0.75 CPU, 96 MiB and Always. Refresh and verify the
  same ID and start time. Verify a stale edit is rejected.
- The ignored Rust test `adapters::live_limits` exercises these engine actions
  with a temporary Alpine 3.21 container. On native Linux it also checks
  cgroup v2 CPU and memory limits inside the running container.

## Full plan follow-up · 19 December 2026

The plan's v0.1 milestone is still open. Package results must be collected
separately for Arch x64, Ubuntu x64, macOS Apple Silicon and Windows 11 x64.
Existing multi-runtime inventory, SSH tools and host mounts extend beyond the
proposed first-release scope. Keep those differences visible during review.

| Plan check | Local evidence | Next installed-app check |
| --- | --- | --- |
| A03 | Simulated 200 and 404 render together, including inert HTML, truncation and binary handling | Send both orders in one tab, open Previous, dismiss with Escape and verify the 404 logs remain selected |
| A06 | Template validation, batch repair and a rejected SQLite write with unchanged revision passed | Confirm a cancelled clear leaves history intact, close the tab and check the earlier body is absent from persistent history |
| A07 | Added a two-port redirect test to Linux CI | Check an untrusted TLS certificate and confirm no HTTP retry |
| A08 | Added a slow POST test that waits for the server to receive the write before cancellation | Check the cancellation warning and verify the service recorded exactly one write |

The current sandbox refused both new loopback fixtures at bind time. To run
them on a machine with loopback access and curl, use
`cargo test --workspace --locked adapters::requests::transport_tests -- --ignored`.
No CI result or native preview status is inferred from the local unit suite.

Before a pilot, repeat A01–A10 on the same package, run the 30-minute log
stress test and record the performance metrics in section 8 of the full plan.
Collect pilot timings and assistance requests only with participants' consent.

## Working tree verification · local tools

The tested Linux x64 build is based on the uncommitted working tree. It is separate from the previously published installers. See [local tools](local-tools.md) for the supported subsets and runtime matrix.

- The release-mode desktop binary built offline. The CLI validated the two-check orders fixture and rejected invalid input with exit status 2. No live workflow was started here.
- Rust passed 93 default tests. Of 17 opt-in tests, the local Compose CLI configuration round trip passed separately. This verified parsing and the frozen configuration for two services, a dependency, a port and a volume. Live up/down still requires the isolated runner.
- All 19 frontend test files passed. The installed Bruno schema package 0.7.0 accepted the exported body modes. The full Bruno application import and export UI still needs an interactive check.
- The synthetic 100-row filter microbenchmark on Linux x64 with Node 26.15.0 measured 0.123 ms p95 across 100 samples after 20 warmups. This does not measure rendering, engine inventory or installed startup.
- The lockfile component inventory contains 615 Cargo and npm components, including build tools and platform variants. It does not cover native system libraries or Caddy. The release script passed its local check with synthetic installer files. Dependency audits are configured for release CI.
- The local sandbox denied socket creation for the invalid-certificate test. Caddy was unavailable. The CI configuration includes the Caddy parser check, TLS fixture, redirect and cancellation checks, orders workflows and disposable Compose lifecycle. No remote results are claimed. Run the optional log stress input on the container verification workflow to collect the 30-minute adapter result.

### Remaining release evidence

For each candidate, capture OS build, CPU, WebView, Docker or Podman version, source revision, installer digest and A01–A10 results. Measure 20 cold starts, idle CPU and total memory including child processes, 100-container inventory, UI filter latency and reconnect behavior. Repeat with the optional proxy. Record port conflicts, unknown host rejection, trust refusal, stale route shutdown and renewal in the proxy test.

Use the synthetic orders fixture for the five-person pilot. With consent, measure time to find order 1, reproduce order 2 and identify the relevant logs. Record assistance and wrong-service selections and compare the participant's usual workflow. Do not collect personal request or log contents. The planned target is four of five finishing unaided in five minutes after setup.

Confirm project licensing, third-party notices, the private vulnerability channel, signing and notarization before releasing. The prototype still lacks automated trust management, simultaneous HTTPS routes and database-backed workflow reports. OAuth and gRPC remain simulated.
