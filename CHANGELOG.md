# StackLab changes

## 1.2.0

- Add desktop OAuth client credentials and reflection-based gRPC via grpcurl.

- Retry interrupted Docker inventory reads and recover partial runtime inventories sooner.
- Enable the standalone API client, workspace collections and environments. Protect unsaved requests when navigating away.
- Save status, time, header and JSON assertions with requests. Run collections sequentially with same-origin JSON chaining and export reports.
- Fix Bruno v1 query parameter interchange. Extend desktop CI to cover loopback requests, cancellation and redirects on Windows and macOS.

## 1.0.0

- Inventory defaults to the chosen engine. Linux users can opt into scanning multiple local runtimes.
- Added guarded Compose project actions and experimental local HTTPS.
- Locked the standalone API client in the sidebar. Container port tests remain available.
- Added saved lifecycle events, workspace workflow reports and multiple local HTTPS routes.
- Added local status-check workflows in the desktop app and CLI.
- Added Windows container environment file support, release dependency inventories and additional verification fixtures.

See [local tools](docs/local-tools.md) for limitations and [acceptance](docs/acceptance.md) for outstanding tests. Earlier version notes are in [docs/releases](docs/releases).
