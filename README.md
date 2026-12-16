# StackLab · Container desktop

Use the sidebar to switch between Containers, Images, Networks and Volumes.
The three read-only screens share a snapshot. Use Refresh to reload it, or
return to Containers and reopen a resource screen. The browser starts disconnected. Choose **Open demo** for simulated data.
Desktop always uses the selected engine, even when the demo URL is opened.

## macOS and Windows (experimental)

Start Docker Desktop with Linux containers and open StackLab. The desktop app uses Local Docker and requires the Docker CLI. It does not install or start a daemon. No Podman setup is needed. Actions affect your existing Docker containers.

Windows uses the local docker_engine named pipe. macOS uses ~/.docker/run/docker.sock or /var/run/docker.sock. Remote contexts are ignored. For development, install Node, pnpm, Rust and the native Tauri build prerequisites, then run `pnpm install` and `pnpm dev`.

## Run

From the repository root on Linux, install Node 22.13+ and pnpm, Rust, the
Tauri 2 Linux development packages including WebKitGTK 4.1, Docker CLI and curl.

```sh
pnpm install
pnpm dev
```

For a browser-only preview use `pnpm dev:web` separately. Browser pages have
no Docker access. The optional demo uses six in-memory fixtures.

## Engine Center

Open **Engine Center** in the sidebar or top bar of the desktop app. Select
an engine to check its socket, resolved path and API response. A check leaves
the workspace on its current engine. Choose **Switch to** to reload the
workspace on a reachable engine. Browser previews cannot probe user services.

For StackLab Engine and Private Docker, review **Setup checks**. Correct the
reported issues in your Linux session, then choose **Check again** and
**Start engine**. Commands shown in the panel are copy-only. StackLab does
not change package installations or socket permissions. A native dialog
confirms each service control action. External engines are read-only here.

## Select a Linux engine

New desktop sessions select **StackLab Engine**. A manual selection lasts
for the current session. If the selected engine is unavailable, StackLab
stays disconnected. It never switches to another engine or demo data automatically.
The desktop selector chooses a local Unix socket explicitly. Changing engines
reloads the UI and discards unsaved requests, selection and chart history.
Docker CLI context settings are left untouched. On Containers, click the
live connection indicator for the resolved socket path, version and engine ID.
The desktop refreshes the visible container inventory every 15 seconds while
idle. Click **Auto · 15s** to switch to manual refresh. After a failure, click
**Refresh** to reconnect. A changed engine identity requires an app restart.

Rust reads the Docker Engine API through system curl on the selected Unix
socket. It reads /info, /containers/json?all=1, per-container inspections,
local image tags and stats. Only selected fields are returned to the UI.
The Docker CLI is still required for lifecycle changes, logs and detailed
resource inventories. Both clients use the same resolved socket.
An empty container list is a valid response. A failed refresh marks the
previous snapshot stale and disables actions.

| Selection | Socket |
| --- | --- |
| StackLab Engine (default) | `$XDG_RUNTIME_DIR/stacklab-runtime/docker.sock` |
| Local Docker | `/var/run/docker.sock` |
| Kiri | `/run/kiri/docker.sock` |
| Rootless Docker | `$XDG_RUNTIME_DIR/docker.sock` |
| Private Docker | `$XDG_RUNTIME_DIR/stacklab-engine/docker.sock` |

A symlink may make Local Docker and Kiri the same engine. Kiri support depends
on the Docker-compatible operations exposed by the installed runtime.

### StackLab Engine (experimental)

Choose this for independent local storage and a service that runs without
the Docker or Kiri daemons. StackLab manages the user service. Rootless
Podman provides container execution and its [Docker compatibility API](https://docs.podman.io/en/latest/markdown/podman-system-service.1.html).
Choose Private Docker if your workflow requires Docker-specific behavior.
Verify client compatibility before using Compose or other integrations.

On Arch Linux, the packages are `podman` and `passt`. Run `pnpm engine:doctor`
from the project root to check prerequisites without starting a service.
Use `pnpm engine:start`, `pnpm engine:status` and `pnpm engine:stop` for the
same user service the desktop manages.

Install Podman with its OCI runtime, rootless network helper (pasta or
slirp4netns), newuidmap, newgidmap and curl. Use a normal Linux account with
subordinate UID/GID ranges and an active systemd user session. Select
**Engine Center → StackLab Engine → Start engine**. This starts the
`stacklab-runtime.service` user unit and waits for the API to answer.
**Stop API** stops access through the socket. Containers can keep running.
Stop workloads individually before stopping the API if desired.

The service has a private socket, persistent data in
`~/.local/share/stacklab-runtime/` and session state in
`$XDG_RUNTIME_DIR/stacklab-podman/`. It starts with its own image inventory.
Access to this socket permits code execution as your user. Keep it private.
Inspect service errors with `journalctl --user -u stacklab-runtime.service`.

The standalone manager builds independently of Tauri. From the repository root
use the following commands in a Linux user session.

```sh
cargo build --release --locked --manifest-path backend/engine/Cargo.toml
engine=backend/engine/target/release/stacklab-engine
"$engine" doctor
"$engine" start
"$engine" status
socket=$("$engine" socket)
docker --host "$socket" info
docker --host "$socket" ps -a
```

Use `"$engine" stop` to stop the API. None of these commands changes the
active Docker context. The desktop still uses the Docker CLI for some calls.

### Private Docker (experimental)

This is a dedicated rootless Docker daemon managed by StackLab through a
transient Linux systemd user service. It does not import other engines' images,
containers or volumes. It needs a systemd user session, Docker CLI, dockerd,
dockerd-rootless.sh, rootlesskit, newuidmap and newgidmap in `/usr/bin`, a
rootless networking helper such as slirp4netns and configured subordinate
UID/GID ranges. See [Docker rootless prerequisites](https://docs.docker.com/engine/security/rootless/).
The application does not install packages or change system permissions.

Select **Private Docker**, choose **Start engine** and confirm. The daemon
keeps running after the window closes while the user service is active.
**Stop engine** interrupts its containers and retains data under
`~/.local/share/stacklab-engine/docker`. Check `journalctl --user -u stacklab-engine.service` for errors.

To compare with the desktop inventory, run these read-only commands while
Private Docker is running.

```sh
socket="unix://$XDG_RUNTIME_DIR/stacklab-engine/docker.sock"
docker --host "$socket" info --format '{{.ID}}'
docker --host "$socket" ps -a --no-trunc
docker --host "$socket" image ls
```

## What to check

- Filter by name, image, network, port, ID or engine. A selection remains
  visible in the inspector when a filter hides its row.
- Create from a local tagged image. Supply both TCP ports or neither.
  Creation does not start the process. Published ports bind to 127.0.0.1.
- Start, restart or stop the selected container. Use the overflow menu
  for creation time and removal. Removal never uses force or deletes volumes.
- Select a TCP mapping to fill in GET /health. Live requests use system
  curl, only for the selected running container's published IPv4 loopback
  or wildcard binding. No custom headers, credentials, redirects or arbitrary
  URLs. The other request fields are preview drafts only.
- View logs fetches a snapshot of up to 200 lines. Common sensitive lines
  are hidden on a best-effort basis. Treat logs and responses as private.

## Source and verification

- frontend/src/main.tsx mounts the React app.
- frontend/src/components/App.tsx owns selection, layout and shared state.
- frontend/src/components/ContainerDialog.tsx handles lifecycle forms.
- frontend/src/components/Dock.tsx owns the request and logs panels.
- frontend/src/style.css defines the Tailwind theme and shared utilities.
- frontend/src/inventory.ts separates desktop IPC and browser fixtures.
- backend/src-tauri/src contains commands, application session, domain
  policies and the Docker API and CLI adapters. The session pins a socket and
  engine ID on first connection. It serializes operations. Each selection pins its own identity. Interrupted actions require native confirmation.
- Run `node --experimental-strip-types --test frontend/tests/containers.mjs`
  to exercise the fixture lifecycle. Run `pnpm test` for Rust tests and
  the frontend build. Run `pnpm build` for the desktop executable.
- This is a development build. Verify the Tauri integration and lifecycle
  against an isolated Docker engine before relying on native operations.

## Container monitoring milestones

Open **Metrics** beside Container details. The demo simulates five minutes
of data. Desktop sampling starts when you open the panel. A selected running
container is sampled every two seconds while visible, with at most one
outstanding request per panel. Closing the panel clears history. Reopening
starts a fresh window. No chart samples are persisted.

The desktop queries the pinned Docker Unix socket using curl and the
non-streaming stats endpoint. CPU uses Docker's current and preceding
counter deltas, scaled by online CPUs. One core is 100%. Memory subtracts
inactive file cache when available. The limit is the engine-reported value.
Rates use the difference between timestamped byte counters in KiB/s.
Totals use MiB. Missing samples, restarts and decreasing counters interrupt
rate calculations. A server without usable counters shows unavailable data.

Open **View logs** to filter the latest 200 lines. Desktop follow polls
every two seconds and skips hidden panels. Pause freezes automatic updates.
A high-volume workload can produce more than 200 lines between polls.
This is a rolling snapshot, not a lossless log stream.

The Containers scope covers selected v0.1 and v0.2 requirements. Neither
release is certified. Live Docker comparisons, restart and disconnect
validation, interactive exec, credential storage and other roadmap modules
remain outstanding. Use pnpm run test:web for the browser model tests.

## Read-only resource inventory (desktop backend)

Invoke `resource_inventory` without arguments. The command returns the pinned
Docker server ID and four fields. The three resource screens call it when opened from Containers and on Refresh.

- `images` contains one row per full image ID with size in bytes, OS,
  architecture and all tags. Keep untagged rows visible. Container creation
  still uses the separate tagged-image allowlist.
- `networks` contains IDs, names, drivers, scope, internal and built-in flags
  and IPAM pools. Endpoint membership does not measure traffic.
- `volumes` contains names, drivers and scope. Usage bytes are unavailable
  (null). Anonymous is true if Docker supplies its anonymous volume label,
  otherwise null. Never infer origin from the length of a name.
- `references` includes running and stopped containers. Join by image_id,
  networks[name].network_id and mounts[].name for volume mounts only.
  Bind mounts expose the container destination and writable flag, omitting
  host paths. A null references field means unknown usage across the entire
  snapshot. Show a warning and offer refresh.

This is a point-in-time display assembled from multiple Docker calls. Never
use it to authorize removal. A failed resource inspection rejects the request.
