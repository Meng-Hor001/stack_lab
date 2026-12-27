# Local development tools

These changes are in the working tree. See [acceptance results](acceptance.md) for the limits of current testing.

## Selecting an engine

On first launch on Linux, choose StackLab Engine, Local Docker, Rootless Docker, Private Docker or Rootless Podman. **Set up StackLab Engine** installs missing supported requirements and starts the engine; the technical checklist stays out of the first-run flow. Package installation is currently automatic only on Arch Linux and still requires administrator authentication. Other Linux distributions open Engine Center for manual setup. On macOS and Windows, choose Docker Desktop. A failed profile stays disconnected. On Linux, **Settings → Engine → Include other runtimes** opts into an aggregate inventory. Changing this preference reloads the app. Save drafts first. Each action uses the resource's own runtime. Disabling this setting returns to the selected profile.

| Runtime | Container and resource actions | Compose file actions | Evidence still needed |
| --- | --- | --- | --- |
| Local Docker on Linux | Available | Docker Compose CLI required | Installed workflow and release tests |
| Rootless or private Docker | Available subject to delegated controllers | Docker Compose CLI required | Daemon restart and capability matrix |
| StackLab Engine on Linux | Podman Docker-compatible API, PID and CPU control subject to host delegation | Docker Compose plugin with membership check | Full ports, events, streaming, cancellation and restart parity |
| Rootless Podman on Linux | Experimental Docker-compatible API, externally managed | Docker Compose plugin with membership check | Live engine and restart checks |
| Docker Desktop on macOS and Windows | Linux containers only | Docker Compose CLI required | Native Docker Desktop and OS store tests |
| Remote Docker over SSH, from Linux | Available, one host at a time | Unavailable | Hosts on separate hardware, slow and interrupted networks |
| Demo | Simulated | Disabled | Installed-package regression |

### Existing rootless Podman

Select **Rootless Podman** to use the current user's existing service at `$XDG_RUNTIME_DIR/podman/podman.sock`. The default storage directory is `$XDG_DATA_HOME/containers/storage` when the data directory is absolute, otherwise `$HOME/.local/share/containers/storage`. Custom graph roots are unsupported. On systemd hosts, start the socket with `systemctl --user start podman.socket` if needed. StackLab checks socket and storage ownership and rejects socket redirects. This profile requires curl and the Docker CLI and leaves service management to you. After a socket replacement, refresh and regenerate saved CLI workflows.

### StackLab Engine on Windows and macOS

Windows and macOS have no Linux kernel, so StackLab Engine runs Docker in a private Linux environment. Docker Desktop is not required, and both can be installed at the same time. Choose **Set up StackLab** on first launch, or open **Engine Center → StackLab Engine**.

| | Windows | macOS |
| --- | --- | --- |
| Requires | Windows 10 or 11 x64 with virtualization turned on | macOS 13 or later |
| Environment | A WSL 2 distribution named `stacklab-engine`, based on Alpine Linux | A virtual machine named `stacklab`, run by Lima with Ubuntu Linux |
| Downloads | About 150 MB | About 1 GB, mostly on the first start |
| Files | `%LOCALAPPDATA%\dev.stacklab.engine` | `~/.stacklab` |
| Docker access | Through `wsl.exe`. No network port is opened | A socket in your home folder |

StackLab checks the Linux image for WSL, Lima and the Docker tools for macOS against checksums built into the app. Docker itself comes from the Alpine package repository on Windows and from Docker's installation script inside the virtual machine on macOS.

Folders you mount must be on a local drive on Windows and in your home folder on macOS. Containers can change them unless you choose read-only. Docker runs as root inside the WSL environment, which can access your Windows drives. Published ports open on this computer only.

The engine keeps running after you close StackLab. Choose **Stop engine** to stop it and its containers. Images, containers and volumes are kept. Restarting the computer also stops it. StackLab Engine uses its own images and volumes, separate from those in Docker Desktop. While Docker Desktop is running, StackLab lists its containers beside them with the label Local Docker.

To limit the engine, open **Settings → Engine**, choose memory and CPUs, then **Save and restart**. This interrupts running containers. On macOS the limits belong to the StackLab virtual machine. A new virtual machine can use up to 2 GB of memory. One created before 0.1.0 keeps its own limit, usually 4 GB. On Windows they are saved in `%USERPROFILE%\.wslconfig` and apply to every WSL 2 environment, including Ubuntu and Docker Desktop, so applying them restarts all of WSL. StackLab keeps your other settings and saves your original file once as `.wslconfig.stacklab-backup`.

On Linux, **Settings → Engine** limits every rootless Podman container of your user, including containers you start with `podman` yourself. StackLab sets `MemoryMax` and `CPUQuota` on the systemd user slice `user.slice`, so new limits apply right away without a restart and persist across logins. The highest setting removes the limit. A container that needs more memory than the new limit can be stopped by the system. To remove the limits by hand, run `systemctl --user set-property user.slice MemoryMax=infinity CPUQuota=`.

Removing StackLab keeps the engine. To delete it **with all its containers and volumes**, run `wsl --unregister stacklab-engine` on Windows. On macOS, stop the engine in StackLab, then run `LIMA_HOME=~/.stacklab/lima ~/.stacklab/tools-1/lima/bin/limactl delete stacklab` and delete `~/.stacklab`.

### Remote Docker over SSH

Open **Engine Center → Remote Docker** on Linux or macOS. StackLab runs `/usr/bin/ssh` with your SSH settings and forwards the remote Docker socket to a private socket that only your user can open. The remote host does not need StackLab or the Docker CLI.

1. Run the `ssh` command shown in Engine Center. Compare the host key fingerprint with one from a trusted source, then accept it. StackLab never accepts a new or changed key.
2. Load a passphrase-protected key into ssh-agent. StackLab does not ask for SSH passwords or passphrases.
3. Enter the host or an alias from `~/.ssh/config`, and the Docker socket path. The default is `/var/run/docker.sock`. Rootless Docker normally uses `/run/user/UID/docker.sock`. Your SSH user needs permission to open it, which gives that user full control of the engine.

Saved hosts contain the address, socket path and key name. They stay on this device. StackLab reopens the last host when the app starts or you choose **Reconnect**. It does not retry in the background. **Disconnect** stops this until you connect again or restart the app.

Published ports open on the remote host. The API client, health checks, workflows and local HTTPS do not use them, and a port in use on this computer does not block one on the remote host. CPU, memory and disk on Overview describe this computer. Compose projects, host directories, and container and project backups need a local engine. Named volumes using the local driver can be backed up and restored over SSH through Backup Center. The server must allow stream-local forwarding. Remote Podman is unsupported because its Docker-compatible API does not keep a stable server identity.

## Compose

Use **Backups** to save, verify and restore an encrypted project copy. See the [project recovery guide](releases/v1.11.0.md) for scheduling, supported volumes and recovery limits.

Open **Containers → Compose** and select a local runtime. Open a trusted YAML file to resolve the project and its adjacent `.env` file. Compose may read referenced files. Review services, dependencies, images, ports, networks, volume mappings and current container states. Use **Logs** on an instance to read recent output. Refresh before acting if the inventory changed.

**Edit YAML** opens the original source, which can include credentials. Validate the draft before saving. Save checks the file again, preserves comments and formatting in untouched sections, and does not apply changes to running containers. A changed file requires reopening. **Stop** leaves containers in place. **Restart** restarts existing containers. Check the project name and affected container IDs in the confirmation prompt.

Both Linux Podman profiles use the Docker Compose plugin on the selected Docker-compatible socket. StackLab compares the full container IDs from Compose with the runtime inventory before review and again before applying changes. A failed query or mismatch stops the operation. No fallback to another runtime occurs.

Start uses local images and leaves existing containers intact. Pull missing images first. Down removes project containers, writable layers and the project network. It omits volume removal. StackLab checks membership again before the action and verifies container results after it. A timeout or failed verification requires an inventory refresh before deciding whether to retry. It does not roll back partial changes.

The supported subset includes one trusted YAML file up to 1 MiB, 1–24 services, isolated services with `network_mode: none`, default or project-owned bridge networks, named project volumes, and explicitly published 127.0.0.1 ports. Select profiles to include optional services. If a project has containers outside the current selection, enable their profiles before managing it.

**Build** runs active local builds with optional args and target. Keep contexts under the project directory and Dockerfiles inside their context. Use a compatible builder, review .dockerignore and avoid secrets in build arguments. Build can replace tags and access the network. StackLab checks paths again after confirmation. Files within the context can still change during a build.

Bind existing project files or directories read-only or writable. Writable mounts expose host files to changes. External networks and volumes can specify existing names. The built-in host, none and bridge networks, privileged configurations, custom names for managed resources and unrecognized options remain blocked. Use the same project name and file for all operations. The status filter **Compose projects** shows existing groups without running Compose.

## Local HTTPS (experimental)

This option requires curl and Caddy 2 with support for the generated [global options](https://caddyserver.com/docs/caddyfile/options). StackLab checks common system install paths and then searches `PATH` for `caddy` (or `caddy.exe`). Direct ports work independently.

1. Select **Settings → Local HTTPS**, choose a running service and review the suggested workspace and service hostname. Choose 8443 through 8450 or an available 443. Do not run the app as administrator to obtain a port.
2. Review the loopback destination and full container ID. Each active route needs a distinct port and hostname. The hostname must resolve locally to IPv4 loopback, optionally alongside IPv6 loopback. The listener uses IPv4.
3. Approving starts a dedicated Caddy child with its management API and automatic trust installation disabled. Before listing a route as active, StackLab uses curl to verify a per-route challenge over HTTPS on IPv4 loopback using the hostname and Caddy root certificate. The probe does not call the container. A local authorization check verifies the engine generation, container ID and binding before proxying. Stale bindings close the route. The engine and network cannot provide an atomic guarantee against port reuse.
4. Use **Export public CA certificate** to save a new certificate file for a client. Use **Disable HTTPS** beside a route to stop it. Switching workspaces or reloading also stops it. If the app crashes, check for a remaining Caddy child before restarting. Avoid stopping unrelated Caddy instances.

Caddy stores its CA under `local-https/data/pki/authorities/local` inside StackLab's local app data directory for `dev.stacklab.desktop`. Keep private keys private. The root can sign other domains. Prefer per-client trust of only `root.crt` for testing, such as `curl --cacert /path/to/root.crt https://orders.stacklab.localhost:8443/health`. No OS trust entry is installed by StackLab. If you manually imported a root, compare its fingerprint against this installation's certificate and remove only that entry from the same certificate manager before deleting local CA files. The cross-platform CI lifecycle check verifies loopback routing, explicit CA trust, rejection of an occupied port, stale-route shutdown and listener cleanup. Browser trust, app reload and sleep/wake behavior still need installed-app checks on each OS.

## Bruno exchange (locked in the Docker build)

When the standalone API client is enabled, use **API client → Collections → Import collection** and select a [Bruno v1 collection JSON](https://github.com/usebruno/bruno/blob/main/packages/bruno-schema/src/collections/index.js) file. Choose **Export Bruno** from the collection menu for the reverse operation. Supported fields include HTTP methods, ordered headers and query parameters, disabled rows, text, JSON and URL-encoded forms. Nested folder paths flatten to one level. Convert Bruno path parameters to templates first. Move URL queries into Params before exporting requests that also have parameter rows.

Scripts, non-HTTP requests, authentication, environments, assertions and examples are excluded. Review the import notice for omissions. Raw text and custom fields can contain secrets. Inspect the file before sharing. This is collection JSON exchange, not a directory of individual `.bru` files.

## Workflows and CLI

From a live container with a published TCP port, choose **More actions → Run workflow**. Enter one to six GET paths and expected HTTP statuses. The optional start action waits one second and leaves the container running. Each request uses the selected loopback binding without credentials, query strings, redirects or retries. Each request has a 30-second timeout. No new step starts after the 60-second workflow budget. A mismatch stops the run.

**Save CLI workflow** writes a JSON file containing the runtime, engine ID, full container ID, name, port mapping and steps. Use synthetic paths only. Regenerate it after replacement. The CLI runs without a confirmation dialog, so inspect the file first.

```sh
stacklab --check-workflow fixtures/workflows/orders.json
stacklab --run-workflow /path/to/your-reviewed-workflow.json
```

The shipped example has synthetic IDs and only demonstrates validation. Validation checks syntax and policy without connecting. A real run prints a JSON report with step numbers, statuses, timings and pass flags. Exit code 0 means success, 1 means a failed assertion and 2 means invalid input, target changes or execution failure. Reports can be redirected to a file. CLI runs write to stdout. On Windows, Command Prompt does not wait for desktop programs, so use `start /wait stacklab …` or redirect the output. With history enabled, completed desktop runs keep the latest 50 reports in SQLite under **Settings → Request history**. Reports include the runtime, container ID, completion time, status codes and timings. They exclude paths and bodies.

## Diagnostics

Open **More actions → Event history**. The view shows current network membership alongside retained lifecycle events and recorded requests matching the container ID. Choose **Save lifecycle events** to retain up to 100 sanitized events for each of 20 containers in this workspace. Clearing history removes requests, workflow reports and saved events. Select a request for a one-second margin on either side. Correlation is approximate. The engine may discard events and history may be disabled. Preview the JSON before exporting. The export includes network count, timestamps, lifecycle actions and request outcomes. It excludes names, IDs, addresses, paths, headers, payloads and raw logs.
