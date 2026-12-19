# Local development tools

These changes are in the working tree. See [acceptance results](acceptance.md) for the limits of current testing.

## Selecting an engine

On first launch on Linux, StackLab Engine is the only live profile offered. **Set up StackLab Engine** installs missing supported requirements and starts the engine; the technical checklist stays out of the first-run flow. Package installation is currently automatic only on Arch Linux and still requires administrator authentication. Other Linux distributions open Engine Center for manual setup. On macOS and Windows, choose Docker Desktop. A failed profile stays disconnected. On Linux, **Settings → Engine → Include other local runtimes** opts into an aggregate inventory. Changing this preference reloads the app. Save drafts first. Each action uses the resource's own runtime. Disabling this setting returns to the selected profile.

| Runtime | Container and resource actions | Compose file actions | Evidence still needed |
| --- | --- | --- | --- |
| Local Docker on Linux | Available | Docker Compose CLI required | Installed workflow and release tests |
| Rootless or private Docker | Available subject to delegated controllers | Docker Compose CLI required | Daemon restart and capability matrix |
| StackLab Engine on Linux | Podman Docker-compatible API, PID and CPU control subject to host delegation | Disabled | Full ports, events, streaming, cancellation and restart parity |
| Docker Desktop on macOS and Windows | Linux containers only | Docker Compose CLI required | Native Docker Desktop and OS store tests |
| Demo | Simulated | Disabled | Installed-package regression |

## Compose

Open **Containers → Compose**, choose the runtime and **Up** or **Down**, then select a trusted local YAML file. The first native prompt permits configuration resolution. Compose can read referenced files during resolution. The next prompt shows the file, project, services, dependencies, images, ports, resources and existing container IDs. Cancel before applying if the resolved project differs from the one intended.

Up uses local images and leaves existing containers intact. Pull missing images first. Down removes project containers, writable layers and the project network. It omits volume removal. StackLab checks membership again before the action and verifies container results after it. A timeout or failed verification requires an inventory refresh before deciding whether to retry. It does not roll back partial changes.

The initial supported subset includes one trusted YAML file up to 1 MiB, 1–24 services, default networking, named project volumes, and explicitly published 127.0.0.1 ports. Host mounts, builds, privileged configurations, external networks, custom resource names and unrecognized service options are rejected. Use the same project name and file for both operations. The status filter **Compose projects** shows existing groups without running Compose.

## Local HTTPS (experimental)

This option requires Caddy 2 with support for the generated [global options](https://caddyserver.com/docs/caddyfile/options). StackLab checks common system install paths and then searches `PATH` for `caddy` (or `caddy.exe`). Direct ports work independently.

1. Select **Settings → Local HTTPS**, choose a running service and review the suggested workspace and service hostname. Choose 8443 or an available 443. Do not run the app as administrator to obtain a port.
2. Review the loopback destination and full container ID. Only a single route can be active. The hostname must resolve locally to IPv4 loopback, optionally alongside IPv6 loopback. The listener uses IPv4.
3. Approving starts a dedicated Caddy child with its management API and automatic trust installation disabled. A local authorization check verifies the engine generation, container ID and binding before proxying. Stale bindings close the route. The engine and network cannot provide an atomic guarantee against port reuse.
4. Use **Disable HTTPS** to stop it. Switching workspaces or reloading also stops it. If the app crashes, check for a remaining Caddy child before restarting. Avoid stopping unrelated Caddy instances.

Caddy stores its CA under `local-https/data/pki/authorities/local` inside StackLab's local app data directory for `dev.stacklab.desktop`. Keep private keys private. The root can sign other domains. Prefer per-client trust of only `root.crt` for testing, such as `curl --cacert /path/to/root.crt https://orders.stacklab.localhost:8443/health`. No OS trust entry is installed by StackLab. If you manually imported a root, compare its fingerprint against this installation's certificate and remove only that entry from the same certificate manager before deleting local CA files. The cross-platform CI lifecycle check verifies loopback routing, explicit CA trust, rejection of an occupied port, stale-route shutdown and listener cleanup. Browser trust, app reload and sleep/wake behavior still need installed-app checks on each OS.

## Bruno exchange

Use **API client → Collections → Import collection** and select a [Bruno v1 collection JSON](https://github.com/usebruno/bruno/blob/main/packages/bruno-schema/src/collections/index.js) file. Choose **Export Bruno** from the collection menu for the reverse operation. Supported fields include HTTP methods, ordered headers and query parameters, disabled rows, text, JSON and URL-encoded forms. Nested folder paths flatten to one level. Convert Bruno path parameters to templates first. Move URL queries into Params before exporting requests that also have parameter rows.

Scripts, non-HTTP requests, authentication, environments, assertions and examples are excluded. Review the import notice for omissions. Raw text and custom fields can contain secrets. Inspect the file before sharing. This is collection JSON exchange, not a directory of individual `.bru` files.

## Workflows and CLI

From a live container with a published TCP port, choose **More actions → Run workflow**. Enter one to six GET paths and expected HTTP statuses. The optional start action waits one second and leaves the container running. Each request uses the selected loopback binding without credentials, query strings, redirects or retries. Each request has a 30-second timeout. No new step starts after the 60-second workflow budget. A mismatch stops the run.

**Save CLI workflow** writes a JSON file containing the runtime, engine ID, full container ID, name, port mapping and steps. Use synthetic paths only. Regenerate it after replacement. The CLI runs without a confirmation dialog, so inspect the file first.

```sh
stacklab --check-workflow fixtures/workflows/orders.json
stacklab --run-workflow /path/to/your-reviewed-workflow.json
```

The shipped example has synthetic IDs and only demonstrates validation. Validation checks syntax and policy without connecting. A real run prints a JSON report with step numbers, statuses, timings and pass flags. Exit code 0 means success, 1 means a failed assertion and 2 means invalid input, target changes or execution failure. Reports can be redirected to a file. Workflows are file-based and run summaries are not saved to SQLite.

## Diagnostics

Open **More actions → Event history**. The view shows current network membership alongside retained lifecycle events and recorded requests matching the container ID. Select a request for a one-second margin on either side. Correlation is approximate. The engine may discard events and history may be disabled. Preview the JSON before exporting. The export includes network count, timestamps, lifecycle actions and request outcomes. It excludes names, IDs, addresses, paths, headers, payloads and raw logs.
