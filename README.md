# StackLab · Container desktop

Use the sidebar to switch between Overview, Containers, Images, Networks and Volumes.
The three read-only screens share a snapshot. Use Refresh to reload it, or
return to Containers and reopen a resource screen. The browser starts disconnected. Choose **Open demo** for simulated data.
Desktop always uses the selected engine, even when the demo URL is opened.

## HTTP API client · Phase 2 preview

Open **API client**. Choose a published TCP service or type a manual HTTP or
HTTPS address. The service selector fills a loopback URL from the last
snapshot. Refresh and review the destination before sending. This editor
sends from the desktop host independently of Docker. The smaller Containers
panel still has its original GET /health restriction.

The HTTP editor supports GET, POST, PUT, PATCH, DELETE, HEAD and OPTIONS,
repeated parameters, custom headers, raw text and validated JSON. Native
requests use the system curl executable with verified TLS, no redirects or
automatic retries, a five-second connection timeout, a 20-second total timeout
and a 1 MiB response preview. Cancel stops waiting for the response. A sent
write can still take effect on the server.

Basic, bearer and API-key header values are session-only. Use Auth for
credentials. Auth requires HTTPS or loopback and a native confirmation for
each authenticated request. Editing the origin clears auth and custom headers.
The URL, response and draft can contain private data. History retains up to
50 method, origin, time and status entries in memory. Switching workspace
clears the editor and its history. No request data is added to SQLite.

Browser demo mode simulates the sample service without network access.
Use the first service and send GET /health to see a simulated 200 response.
An unmatched path on that service returns a simulated 404.

## Workspaces and Overview

Choose **Development** in the header to create, rename, switch or delete a workspace.
At least one workspace must remain. In the desktop workspace picker, **Back up**
saves a verified local copy. **Recover missing** adds missing workspaces and
their references, skipping IDs and names already present.

**Overview** combines Linux host metrics, Docker resource counts, network
activity and the latest API result for the selected workspace and engine.
Host metrics describe the desktop computer. **Open SSH** previews the profile
form only. It does not establish a connection.

Select the workspace subtitle under **Overview**, choose **+ Add** on a
container and select **This workspace**. The running and stopped counts filter
the table. Select the total to clear that filter, or select a row to inspect it.
**All containers** always shows the selected engine independently of membership.

Desktop stores workspace names, the last selection and container references in
`workspaces.sqlite3` in the Tauri app data directory. References include the
selected engine profile, server ID and full container ID. Switching workspaces
leaves the connected engine unchanged. Removing a reference or deleting a
workspace leaves Docker resources untouched. Browser preview changes are in memory.
The desktop build links system SQLite. Install `sqlite` on Arch or
`libsqlite3-dev` on Debian/Ubuntu alongside the Tauri prerequisites.

See [Architecture review](docs/architecture-review.md) for the implementation
boundaries, test scope and remaining work.

## macOS and Windows (experimental)

Start Docker Desktop with Linux containers and open StackLab. The desktop app uses Local Docker and requires the Docker CLI. It does not install or start a daemon. No Podman setup is needed. Actions affect your existing Docker containers.

Windows uses the local docker_engine named pipe. macOS uses ~/.docker/run/docker.sock or /var/run/docker.sock. Remote contexts are ignored. For development, install Node, pnpm, Rust and the native Tauri build prerequisites, then run `pnpm install` and `pnpm dev`.

## Activate the Linux engine

From an Arch Linux desktop session, run `pnpm engine:activate` as your normal
user. Review the package prompt and the optional system socket rule. This
builds the standalone engine, starts its user service, verifies the Docker
API and registers a separate `stacklab` Docker context. It leaves the current
context selected. Inspect it with `docker --context stacklab ps`.

For a portable copy of the manager, run `pnpm engine:package`. Extract the
archive under `backend/engine/target/release` on a compatible Linux system
and run `./activate.sh` from the extracted folder. Add `--alias` to create
`/run/stacklab/docker.sock` on a single-user workstation. Podman, networking
and Docker CLI packages come from the host distribution. The archive contains
the manager and setup scripts only.

## Run

From the repository root on Linux, install Node 22.13+ and pnpm, Rust, the
Tauri 2 Linux development packages including WebKitGTK 4.1, Docker CLI and curl.

```sh
pnpm install
pnpm dev
```

For a browser-only preview use `pnpm dev:web` separately. Browser pages have
no Docker access. The optional demo uses six in-memory fixtures.

## Build for Mac

For a local build, use a Mac with Xcode command line tools, Rust stable
installed through rustup, Node 22.13+ and pnpm 10. From the extracted
StackLab directory run `bash scripts/build-mac.sh`. The script installs
the two Rust targets, runs tests, builds a universal app, checks both
architectures and verifies the signature and disk image. Find the result
in `dist/StackLab-mac-universal.dmg` alongside its SHA-256 checksum.

Alternatively, push the complete source including Cargo.lock to the
`macos-build` branch. Under GitHub Actions → Desktop builds → macos,
download the StackLab-mac-universal artifact. The workflow can also run
manually when it is present on the default branch.

The default build is ad hoc signed for testing. It has no Apple Developer
ID or notarization and Gatekeeper may block downloaded copies. For public
distribution, configure Developer ID signing and Apple notarization on a
trusted Mac. Keep credentials out of this repository.

Open the DMG, copy StackLab into Applications, start Docker Desktop and
open StackLab. Compare the Containers list with `docker --context desktop-linux ps -a`
if that context is available. The app uses the local Docker socket and
leaves the CLI context unchanged.

## Desktop installers

Run `pnpm bundle --bundles appimage` on Linux, `pnpm build:mac`
on macOS or `pnpm bundle --bundles nsis` on Windows. The Desktop builds
workflow runs these jobs on pull requests and manual dispatch. Successful
jobs upload test builds from `target/release/bundle`. Test each on its
target OS before distributing it. Only the Linux app includes the Arch
package setup flow. The AppImage does not embed Podman.

## Engine Center

Open **Engine Center** in the sidebar or top bar of the desktop app. Select
an engine to check its socket, resolved path and API response. A check leaves
the workspace on its current engine. Choose **Switch to** to reload the
workspace on a reachable engine. Browser previews cannot probe user services.

For StackLab Engine and Private Docker, review **Setup checks**. Correct the
reported issues in your Linux session, then choose **Check again** and
**Start engine**. On Arch Linux, **Install missing tools** requests approval
for the listed packages and their dependencies through polkit and pacman.
This requires a desktop authentication agent. Other distributions use manual
package installation. Choosing Kiri or Local Docker skips this installer.
StackLab leaves socket permissions and external engine services alone.

## Select a Linux engine

On first launch, choose **StackLab Engine**, **Kiri**, or **Local Docker**.
StackLab remembers the selection across launches. Change it in Engine Center. If the selected engine is unavailable, StackLab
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

On Arch Linux, choose **Set up StackLab → Install missing tools** on first
launch or run `pnpm engine:setup` from the project root. Review the packages
before approving. The installer checks for Podman, a rootless networking
helper, the Docker CLI, curl and UID/GID helpers. Arch supplies the CLI in
the docker package. StackLab does not start its daemon. Run `pnpm engine:doctor`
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

### Optional Linux socket at `/run/stacklab/docker.sock`

On a single-user workstation, expose the same rootless API at a stable path.
Run the generator as the desktop user. Only installing the rule and creating
the alias require administrator access. Use this on a machine where the
StackLab path and rule are unused.

```sh
backend/engine/linux/socket-config.sh > stacklab-socket.conf &&
  sudo install -m 0644 stacklab-socket.conf /etc/tmpfiles.d/stacklab-socket.conf &&
  sudo systemd-tmpfiles --create /etc/tmpfiles.d/stacklab-socket.conf
pnpm engine:start
docker --host unix:///run/stacklab/docker.sock info
```

The rule recreates the link at boot. It points to the selected user's
private socket, which only serves requests while StackLab Engine is running.
Use this endpoint as that user only. It does not change Kiri or the default
Docker socket. To register a separate CLI context once, run

```sh
docker context create stacklab --docker host=unix:///run/stacklab/docker.sock
docker --context stacklab ps
```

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
- frontend/src/App.tsx routes pages in frontend/src/screens.
- frontend/src/state owns inventory refresh, selection, engine and workspace state.
- frontend/src/domain contains data types and display and filtering rules.
- frontend/src/components/ContainerDialog.tsx handles lifecycle forms.
- frontend/src/components/Dock.tsx owns the request and logs panels.
- frontend/src/style.css defines the Tailwind theme and shared utilities.
- frontend/src/inventory.ts selects the session. Desktop commands go through
  frontend/src/ipc/client.ts. In-memory fixtures live under frontend/src/demo.
- backend/src-tauri/src contains commands, application session, domain
  policies and the Docker API and CLI adapters. The session pins a socket and
  engine ID on first connection. It serializes mutations per profile and releases
  the lock before long reads. Stop, restart and remove require native confirmation.
- Run `node --experimental-strip-types --test frontend/tests/containers.mjs`
  to exercise the fixture lifecycle. Run `pnpm test` for Rust tests and
  the frontend build. Run `cargo test --manifest-path backend/engine/Cargo.toml --locked`
  for the standalone engine suite. Run `pnpm build` for the desktop executable.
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


## Live lifecycle test

Use the **Desktop builds** GitHub Actions workflow on a fresh GitHub-hosted
Linux runner. The workflow runs the loopback HTTP test, then calls
`scripts/verify-disposable-docker.sh`. The script checks the same local socket
StackLab uses and stops if any running or stopped containers exist. The runner
is discarded after the job. Do not run the lifecycle test on a shared engine.

The test creates a uniquely named container without published ports, starts
and restarts it, reads inventory and logs, stops and removes it, then checks
that its ID disappeared. Cleanup targets only the ID returned by creation.
