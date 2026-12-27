<p align="center"><img src="frontend/public/icons/mark.svg" alt="" width="90"></p>

# StackLab

[![Desktop builds](https://github.com/Meng-Hor001/stack_lab/actions/workflows/desktop.yml/badge.svg?branch=Main)](https://github.com/Meng-Hor001/stack_lab/actions/workflows/desktop.yml)
[![Latest release](https://img.shields.io/github/v/release/Meng-Hor001/stack_lab)](https://github.com/Meng-Hor001/stack_lab/releases/latest)

**Inspect a local container, test its API and read the service logs in one desktop workspace.** StackLab runs on Linux, Windows and macOS. It uses Rust, Tauri and React.

[Download](https://github.com/Meng-Hor001/stack_lab/releases/latest) · [Installation](#install-or-remove-stacklab) · [Roadmap](docs/roadmap.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Code signing policy](CODE_SIGNING.md) · [Privacy policy](PRIVACY.md)

![StackLab demo showing an Orders API health check, a 200 OK response and the service logs](site/images/api.png)

## License

StackLab is licensed under the [Apache License 2.0](LICENSE). Third-party components retain their own licenses, including [IBM Plex Sans](frontend/src/fonts/LICENSE-ibm-plex-sans.txt) and [IBM Plex Mono](frontend/src/fonts/LICENSE-ibm-plex-mono.txt).

## Try a request without Docker

With Node 22.13+ and pnpm 10 installed, run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm dev:web
```

Open [the browser demo](http://127.0.0.1:1420/?demo=1). Select **API client → Orders → Health check** and click **Send**. Look for HTTP 200 and the matching log entry. Under **Checks**, enter 200 as the expected status. The demo uses synthetic data and leaves local containers untouched.

| [Container inventory](site/images/containers.png) | [Volume inventory](site/images/volumes.png) |
| --- | --- |
| ![Running and stopped containers grouped by Compose project](site/images/containers.png) | ![Volume sizes and attachments in the demo](site/images/volumes.png) |

## Where StackLab fits

| Workflow | Starting point |
| --- | --- |
| Manage a Docker Desktop runtime and inspect its containers | [Docker Desktop Containers view](https://docs.docker.com/desktop/use-desktop/container/) |
| Organize API requests into reusable collections | [Postman collections](https://learning.postman.com/docs/collections/collections-overview/) |
| Follow a local service from its published port to a request, response and logs | StackLab on a supported runtime. On Windows and macOS, set up StackLab Engine or start Docker Desktop with Linux containers. |

See [local tools and limitations](docs/local-tools.md) for Compose, HTTPS, workflows and diagnostics. Check the [release notes](docs/releases/v1.23.0.md) before upgrading.

## How it works

```mermaid
flowchart LR
  UI[React interface] --> IPC[Typed Tauri commands]
  IPC --> Rust[Rust validation and adapters]
  Rust --> Engine[Local container runtime]
  Rust --> HTTP[HTTP services]
  Rust --> DB[(SQLite workspace)]
  UI --> Demo[In-memory demo fixtures]
```

## Install or remove StackLab

### Install with one command

Linux and macOS:

```sh
curl -fsSL https://github.com/Meng-Hor001/stack_lab/releases/latest/download/install.sh | sh
```

Windows, in Command Prompt or PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -c "irm https://github.com/Meng-Hor001/stack_lab/releases/latest/download/install.ps1 | iex"
```

Run the same command again to update. The script downloads the latest release, checks it against the published SHA-256 and stops if they differ. A match proves the file is complete, not who published it. Open the script's address in a browser first if you want to read it.

- **Ubuntu 22.04, Debian 12 or newer** use the `.deb` package and **Arch Linux** uses the pacman package. Both ask for your password.
- **Other Linux systems** get the AppImage in `~/.local/bin` with an app menu entry. Add `-s -- --appimage` after `sh` to choose this without sudo. To remove it, delete `~/.local/bin/StackLab.AppImage`, `~/.local/share/applications/stacklab.desktop` and `~/.local/share/icons/stacklab.png`.
- **macOS** installs to Applications, or to `~/Applications` if you cannot write there. The app is ad hoc signed and not notarized. Files downloaded by a terminal command are not checked by Gatekeeper.
- **Windows x64** runs the unsigned setup for your user only, without administrator rights.

To install a specific release on Linux or macOS, add `-s -- --version 0.2.0` after `sh`. On Windows, set the `STACKLAB_VERSION` environment variable first.

### Install from a file

Replace the example version with the version you download. Download your installer and **SHA256SUMS** from [GitHub Releases](https://github.com/Meng-Hor001/stack_lab/releases/latest).
Compare the file’s SHA-256 digest against the matching line. Use `sha256sum`
on Linux, `shasum -a 256` on macOS or `Get-FileHash` in PowerShell.

| Platform | Install | Remove |
| --- | --- | --- |
| Arch Linux x86-64 | `sudo pacman -U ./stacklab-0.2.0-1-x86_64.pkg.tar.zst` | `sudo pacman -R stacklab` |
| Ubuntu x86-64 | `sudo apt install ./StackLab_0.2.0_amd64.deb` | `sudo apt remove stack-lab` |
| Linux AppImage | Grant execute permission and open the file. FUSE 2 may be required. | Delete the AppImage |
| Windows x64 | Run the unsigned setup executable | Settings → Apps → Installed apps → StackLab → Uninstall |
| macOS | Drag StackLab from the DMG to Applications. This build is ad hoc signed and may be blocked by Gatekeeper. | Move StackLab from Applications to Trash |

Linux packages add a launcher to the application menu. Install the Docker CLI for
lifecycle actions and logs. On Windows and macOS, start Docker Desktop with Linux
containers. Removing the desktop app leaves workspace data and independent engines intact.

## Request tracing and log export

1. In **API client**, choose a linked HTTP service. Under **Headers**, enable **Send a new X-Request-ID with each request** and send it. If the service logs that field, matching lines appear first. **Open logs → Show time window** includes neighboring requests. A time window alone cannot prove which request produced a line.
2. In **Open logs** or the container log viewer, combine text, stream and severity filters. Unclassified lines include messages without a recognized level prefix.
3. Choose **Export** to freeze the filtered lines. Review the TXT or JSON preview, then save to a new file. The 4 MiB limit includes the JSON transfer envelope. Narrow the filter if necessary.

Export masks common credential patterns and query strings. It can miss sensitive free text. **Copy** copies the original filtered lines. Review all diagnostics before sharing.

## Navigation

Open **Tools → API client** for standalone HTTP requests, collections and environments. After sending, use **Response → Checks** to verify status, maximum duration, required headers and JSON values. Save the request to retain the checks.

Open **Monitoring** to compare CPU, memory, network and disk use across running containers. See the [monitoring guide](docs/releases/v1.14.0.md) for history, alerts and limits.

Open **Logs** to read up to 12 containers together, and **Tools → Disk cleanup** to delete images, stopped containers and volumes that nothing uses.

Open **Containers** for the full list. Compose projects are grouped in it; choose **Compose** in the status menu to show only those.
Press Ctrl+K to search containers, images, saved requests and settings, or to run a command. Use the refresh icon on the inventory page for a new snapshot.
Open **Settings** to manage workspaces, appearance, engine resources, local HTTPS, credentials and request history. Choose a page in the menu on the left.
Use the arrow on the sidebar's edge to collapse it to icons and to expand it again.
StackLab remembers your choice on this device.
On desktop, open **Engine Center** from the same sidebar to troubleshoot a connection.

Use **All**, **Running**, or **Stopped** to filter the search results. Click a column
heading to sort by name, status or image. Click it again to reverse the order and a
third time to reset. The button next to the status menu remembers your preferred row density.

The sidebar shows resource counts and this computer’s CPU and memory usage.
Images, Networks and Volumes share their inventory with the sidebar. In a resource’s
details, click an attached container name to open its details on the same runtime.
Empty lists offer a next step based on the current connection and filters.

### Tray icon and alerts

The tray icon opens the window, starts or stops StackLab Engine and quits. Turn on **Settings → General → Keep running in the tray** to hide the window when you close it.

StackLab tells you when a container fails, keeps restarting or becomes unhealthy. If the window is hidden or behind another one, it also sends a desktop notification. Containers you stop stay quiet. Change this in **Settings → Notifications**.

## Changes in 0.1.3

**All containers** lists every reachable local runtime together. Search by runtime
name, service, ID or port. Check the runtime label before acting. **Create container**
offers images belonging to the chosen destination. If the runtime disappears, StackLab
cannot verify the action and does not retry it on a different runtime.

StackLab checks GitHub for a newer stable release at startup and every six hours. Each
check exposes your IP address to GitHub. Turn off **Check for updates automatically** in
**About** to stop it. No container data, credentials or workspace information is included.
### Signed updates from v1.9.0

Install the first updater-enabled release manually. From v1.14.0, a card in the sidebar shows each new version. Choose **See what’s new** to read the changes of every version since yours. This loads the release notes from GitHub. Choose **Update now** to download a compatible package, review the native confirmation and restart. The updater checks a version-bound signature against the public key shipped with the app. If you cancel at confirmation, the downloaded package is discarded. On v1.9.0 and v1.9.1, open **About → Check for updates** instead. Arch packages update in the app from v1.14.0, using pacman with administrator approval. See [release signing](docs/updater.md) for maintainer setup and platform details.

## Changes in 0.1.2

After **Restart**, StackLab checks the same container on the selected engine
and compares its start time before and after the command. If Docker cannot
confirm a new running instance, StackLab refreshes the inventory and reports
the uncertainty. Check the container and its logs before retrying.

## Changes in 0.1.1

- Health checks use live TCP bindings on IPv4 loopback or wildcard addresses.
  Select a port in the inspector and choose **Check health** to send GET /health.
- If the selected mapping disappears, select another eligible port explicitly.
  StackLab discards results if the container restarts, the binding changes or
  the engine identity check fails during the probe.
- **View logs** follows running containers. Pausing
  closes the live stream and keeps the displayed lines.
  Use **Refresh** to read a new snapshot while paused.

## Image updates and vulnerability scans

Select an image in **Images** to compare its digest with the registry, pull a changed tag or [scan installed packages using Trivy](docs/releases/v1.23.0.md).

## Backup and restore

1. Stop the container. Open **Containers → More actions → Back up container**. Choose a new `.slbackup` filename. StackLab commits a temporary image and saves it by ID.
2. Store the archive privately. It includes image layers, the writable filesystem and image configuration, which can contain environment secrets. The archive is unencrypted. Back up mounted data and databases separately.
3. Select **Containers → Restore**, select a connected runtime, enter an unused container name and choose your archive. Restore only files you trust. The SHA-256 checksum detects corruption and cannot establish authorship.
4. Review the new stopped container. It starts with networking disabled. Reconfigure networks, mounts, ports, restart policies and resource limits separately. Loading an image can leave an image in the destination runtime if creation fails.

### Move from Docker Desktop to StackLab Engine

1. Keep Docker Desktop, Docker or Podman running. Its containers appear in **Containers**. Start StackLab Engine too.
2. Stop the container, then choose **More actions → Copy to StackLab Engine**. Review what is copied and what is not. For a whole Compose project, stop all of it and choose **Copy to StackLab** on the project's row. Containers that share a volume share the copy too.
3. Start the new container and check your data before you delete the original. Both use the same ports, so run one at a time.

The copy keeps the container's files, environment, ports, limits, restart policy, networks and volume data with its owners. Mounted folders are shared, not copied. Extra privileges, devices and similar settings are left out and listed first. The copied image contains the container's environment, which can include passwords. A failed or cancelled copy is removed from StackLab Engine. For a project, that means every container of it. Copies need free disk space for a temporary archive of the largest part.

### Local and remote volume recovery

Use **Tools → Backup Center** to manage backups and review completed transfers. On Linux and macOS, [move named volumes between Docker hosts over SSH](docs/releases/v1.18.0.md).

1. Make sure the selected runtime has a trusted local `alpine:3.21` image. StackLab runs it without networking and never pulls it automatically.
2. Shut down every attached workload cleanly and keep it stopped. In **Volumes**, select a local named volume, choose **Back up**, review the attachments and save a new `.slvolume` file. Protect this unencrypted file like the original data.
3. Select **Volumes → Restore**, choose the destination runtime and enter an unused name. Choose a trusted archive and review the verified summary. Allow temporary disk space for a copy of the archive.
4. Attach the restored volume to a separate test container at the original mount path. Use the same application or database version, check a known record and verify file ownership before switching over. Keep the source for rollback. If a restore fails, inspect the named partial volume and retry with another fresh name.

See [volume recovery checks and format limits](docs/releases/v1.6.0.md).

## Container management

- **Create container** supports up to 32 loopback TCP or UDP mappings, CPU
  limits in fractional cores, memory in MiB and a restart policy with optional
  retries for on-failure. Blank resource fields leave the engine defaults.
  Under **Startup command and working directory**, enter one argument per
  line. For example, put `sleep` and `300` on separate lines. If you set an
  entrypoint executable, enter only its arguments. Avoid secrets in arguments.
- **Container details → … → Resource limits and restart** updates the selected
  container in place after confirmation. Blank CPU or memory fields keep the
  existing limits. The engine may reject updates because of platform, swap or
  workload constraints. Review the refreshed configuration after a failure
  because runtimes can apply changes partially. Compose can overwrite manual
  changes. To remove a limit or change startup options and ports, create a
  stopped duplicate and review its settings before starting it.

- **Container details → … → Duplicate container** creates a stopped container
  from the original image ID on the same runtime. Review the suggested name.
  Review the prefilled limits and restart policy. Choose a TCP or UDP
  mapping to suggest a different loopback port. Check conflicts
  before creating the copy. You can opt into sharing a named volume read-only.
  The image defaults apply. StackLab does not copy the writable layer, custom
  command, environment overrides, bind mounts, network membership or privileges.
- **Container details → Resource connections** shows linked images, networks,
  mounts and other containers using them. Choose a resource to inspect it.
  Sharing a network does not prove services communicate.
- **Networks → Attach container** lists unattached running containers on that
  runtime. Choose **Detach** beside a running member to disconnect it.
  Only user-defined local bridge networks support these actions. Review the
  full IDs in the native confirmation. Detaching can interrupt traffic.
- **Images → Add tag** adds a local repository and explicit tag such as
  `team/orders:dev`. StackLab checks for existing tags, confirms the image ID
  and verifies the result. Adding a tag does not push it.
- The desktop checks recent Docker events every four seconds while visible.
  It refreshes on changes, retries unavailable engines and periodically reloads
  inventory to cover missed events. A changed engine identity requires review
  and an app restart. Metrics start a new history when a container restarts.

- Find containers by name, image, port or status and inspect their configuration.
- Create a stopped container from a local image, then start, stop, restart or remove it.
- When a container stops with an error, the list shows a short reason and Container details explains it: an empty or missing mounted folder, running out of memory, an image for another CPU, a missing or non-executable command, or a privileged container on an engine without root. StackLab checks mounted folders only on this computer.
- Select a container to load its latest 200 log lines. Search, wrap, filter streams or copy matching lines. Metrics shows CPU, memory, network and disk activity.
- Create supports NAME=value environment lines and named volumes such as app-data:/data or app-config:/etc/app:ro. The engine may create missing volumes. Avoid secrets in environment variables. On Windows, StackLab writes overrides to a temporary plaintext file under `%LOCALAPPDATA%` and removes it when Docker returns. A forced shutdown can leave a `stacklab-<UUID>.env` file there.
- On **Containers**, click **Terminal** at the bottom right with no selection to open your default local shell in your home directory. It runs as your desktop user, even when Docker is offline. Select a running container first to open a shell inside it. Choose **View logs** in Container details to see logs. The first container tab uses `/bin/sh`. Select `/bin/bash` and click **+** after the last tab for Bash if installed. Up to six tabs share the selected container. A dot on each tab shows whether its shell is live, connecting or ended. Double-click a tab to rename it and middle-click to close it. Ctrl+Shift+T opens a tab, Ctrl+Shift+W closes it and Ctrl+PageDown or Ctrl+PageUp switches tabs. Drag the splitter to resize the terminal. Click the arrow at the top right to hide the terminal while its shells keep running. Click **×** on a tab to close it or **×** at the far right to close all terminal sessions. Ctrl+Shift+C copies a selection.
- Container terminal commands run inside the selected container with its configured permissions. Use `exit` to end the shell. Changing containers or leaving Containers closes local sessions. Closing a tab does not guarantee that processes started in the container stop. On Linux, **External** opens a separate terminal emulator.
- **Files** lists directories and previews up to 64 KiB of text using `/bin/sh` and `head` in a running container. Save a file or folder to your computer, or use **Add files** and **Add folder** to copy into the open directory. Links and special files are left out.
- Select containers or a Compose group. Stop targets running members. Delete targets only eligible stopped members. Review names, runtimes and IDs. Desktop confirms each removal and stops the batch on cancellation or error. Already removed containers cannot be restored. Named volumes remain.

Open **Engine Center** to select and verify a connection, then return to
**Containers**. Confirm the engine and container name before changing state.
Choose **Explore demo** at first launch or in **Settings** to
explore the app without Docker. Demo changes are held in memory. Choose
**Disconnect** in **Settings** to leave the demo and reload the desktop app.
Switching modes reloads the window and closes open terminals.

## Preview features

**Images**, **Networks** and **Volumes** show resources from connected runtimes.
Search by name, ID, mount path, subnet or container. Select a row or use its
**…** menu to inspect and copy identifiers. The desktop inspector offers
**Start**, **Stop**, **Restart** and **View logs** for attached containers.
The browser demo keeps the resource pages read-only.

- **Images** — Pull a tagged image (for example `docker.io/library/nginx:alpine`), or search Docker Hub and choose a tag.
- **Images → Build image** — Choose a project folder, a Dockerfile and a name. Builds run on engines on this computer. Do not put passwords in build arguments, because they can stay in the image.
- **Images → Registries** — Sign in to download and push private images. Passwords stay in the system credential store, and StackLab checks them with the registry before it saves them.
- **Images → Push** — Upload a tagged image to the registry in its name. Docker Hub needs a sign-in and your user name in the tag.
  Pulling can move a tag. **Run container** starts the selected image ID with
  its default command and no published ports. For custom configuration, use
  **Containers → Create container**. Only run images you trust.
- **Networks** — Create a bridge network or delete an unused user-defined
  local network. System networks are protected.
- **Volumes** — Create a local volume or permanently delete an unused local
  volume. Deletion destroys its data. Bind mounts cannot be deleted here.

Review the runtime and target in the native confirmation. Deletion is blocked
for stopped or running container references, incomplete scans, images with
multiple tags and volumes without a creation time. StackLab never requests
forced removal from these pages.

When multiple runtimes are connected, filter **Containers** by runtime. In a running container’s details, select a published local TCP port to test that container in the request dock.

<details>
<summary>Standalone API client reference</summary>

### API client

Requests opened from a published port or linked with the service selector remember
the runtime, Docker server, full container ID and exact TCP binding in this workspace.
OpenAPI operation tabs inherit that link. Before sending, StackLab checks the
current engine session and inspects the running container again. If the service
changes, refresh services and select the intended container. Changing the selection
clears Auth and headers. Review the path, parameters and body before sending,
then save to update the link. A port can still change between inspection and connection.

Manual URLs, older requests without links and imported collections have no
container identity check. Use the service selector to link them. Collection
exports omit local container identities but retain request URLs.

In a narrow window, use the panel button in the heading to show or hide the library.

Put a path value in braces, such as `/orders/{order_id}`, to fill it in under **Params**. Send stays off until every path value is set. Values are not saved.

**OAuth 2.0** supports client credentials with client_secret_basic on desktop. Enter the token endpoint and API URL over HTTPS or loopback. A successful response opens an HTTP tab with a session bearer token. Request another token after expiry for client credentials.

For public clients, choose **Authorization code with PKCE**. Register an unused loopback redirect address without a query. Enter the authorization and token endpoints, client ID, redirect address and API URL. Copy the generated link into your browser. After sign-in, copy the entire redirected address back to StackLab within ten minutes. The browser may show a connection error because StackLab does not start a listener. Keep both URLs private. If the provider issues a refresh token, StackLab renews the grant on the next send after expiry. Close the tab to discard the session.

**gRPC** supports native unary calls from a self-contained `.proto` file up to 256 KiB. Choose the file, select the method, enter a host and port, then enter a JSON request. For server reflection, install grpcurl on PATH and use **List services**. TLS is the default. Plaintext works only on loopback. Calls have a 25-second deadline. StackLab remembers the address, method, message and `.proto` file for each workspace.

**Streams** is available in the desktop API client. Enter a WSS URL to send text and receive WebSocket messages, or an HTTPS URL to receive server-sent events. Loopback also accepts WS and HTTP. Review the origin and connect. The viewer shows the latest 100 messages. Disconnect or switch protocols to stop. Connections do not reconnect automatically. The address and your message stay when you leave. Passwords and tokens in them are not written to disk.

- Click **+** beside **Collections** to create a collection. Use the folder button on a collection to add a folder. Click **+** on either row to create a GET request. Name it inline or press F2 to rename it later.
- Drag a saved request onto another collection or folder. Right-click a row to duplicate it and its saved contents. StackLab remembers collapsed rows per workspace.
- Click **Save** or press Ctrl+S (⌘S on Mac) to update a request. A new scratch tab asks for a name and location on first save. Use Ctrl+Shift+S (⌘Shift+S on Mac) to save a copy. Open the **…** menu to rename, move or delete a request.
- Uncheck a parameter, header or form field to keep it in the template without sending it. In **Body**, choose JSON, raw text or a URL-encoded form. **Format** and **Minify** preserve large IDs, duplicate keys and string contents. Send with Ctrl+Enter (⌘Enter on Mac).
- A dot marks unsaved edits. Open tabs and unsaved edits come back when you return to the client or restart StackLab, separately for each workspace. Session authentication and responses last until you quit. Passwords, tokens and credential headers are never written to disk, so enter them again after a restart. StackLab asks before closing an edited tab or leaving while a request is in progress.
- Click **+** beside **Environments** at the bottom of the library. Add a variable named `baseUrl` with a value such as `http://127.0.0.1:18080`, then use `{{baseUrl}}/health` in the URL bar. Switch environments with the selector in that section. Use the pencil beside **Environments** to edit variables.
- Type `{{` to see matching variable names. Use the arrow keys and Enter or Tab to insert one. Missing variables disable Send. Create another environment with **Copy variables from** to reuse settings with blank secrets. When the sidebar is hidden, switch environments from the request tab strip.
- Mark sensitive variables as **Secret**. Use `{{token}}` in the Auth secret field for a variable named `token`. Secret values and Auth settings clear when you leave the client. Saved URLs, parameters, headers, bodies and ordinary variables are plain text. Changing the destination clears Auth. Editing the URL to point to another origin also clears headers. Switching environments keeps headers and asks for review before sending them to a new origin.
- Choose **… → Export JSON** on a collection and pick a new filename. The import button beside **Collections** reads StackLab collection JSON. Exports include request templates and folders. They exclude environments, responses and Auth settings. Check for private values before sharing. Each workspace library has a 4 MiB limit.
- Import Postman Collection v2.1 JSON beside **Collections**. Use **… → Export Postman** to share a collection. Nested folders become single folder names joined by ` / `. Scripts, examples, Auth and collection variables do not transfer. Review URLs and headers before sending.
- Import Postman environment JSON beside **Environments** and review the variables before saving. Disabled variables are skipped. Secret values and values with sensitive names such as `token` are cleared on import. Use the environment pencil to export. Secret values are blank in the file.

In **Body → JSON**, use **Import** to choose a local UTF-8 JSON file up to
1 MiB. Review the replacement prompt before applying it. The editor checks
JSON as you type. Templates with environment variables are checked on send.
For drafts over 64,000 characters or 4,000 lines, the editor uses plain text
to keep typing responsive.

Drag the divider between request and response to resize the panes, or focus
it and use the arrow keys. Double-click to reset. Use the search icon in the
response to find text in the body or headers. Enter and Shift+Enter move
between matches, up to the first 1,000. Escape closes search.

### Inspect the response and logs

Send a request linked to a running container. The response and the latest 200
lines in the request window appear together. Drag the divider or use its arrow
keys. **Approximate** means the log timestamps fall within the UTC request
interval plus the selected margin of 1, 5 or 30 seconds. This can include
unrelated traffic. Change the margin, filter stdout or stderr, search and copy
matching lines without sending the request again.

In **Headers**, opt into a unique X-Request-ID for each linked request.
If your service logs an exact field such as `X-Request-ID=<uuid>`, select
**ID matches** to narrow the window. Up to four requests can be in progress
across tabs. Cancellation stops local waiting and cannot undo a server write.

After a second send, click **Previous** in the response bar to inspect the earlier
status, URL, headers and body. Use **Compare** to pin a baseline and inspect changed fields.
The previous reply and optional baseline stay in the current tab.
Changing service or origin clears it. Logs remain associated with the current response.

Choose **Run collection** to select and reorder requests, run saved checks and export a report.
See the [Advanced API Client guide](docs/releases/v1.13.0.md) for chaining and failure handling.

Use **Review saved fields** in the Save request dialog to inspect the template.
StackLab checks common credential names in URL queries, headers, parameters,
forms and parsed JSON before saving. Check free text and custom fields yourself.
Use **Review sensitive fields** in Collections to fix older flagged templates together before the library can
be saved again. Backup restoration also checks templates and can reject a backup
containing those values. Keep the original backup.

**History** stores metadata for up to 100 completed requests per desktop workspace,
including unsaved requests. It records the origin, method, start time, status,
elapsed time and optional container ID. Select an entry to open the request again.
For that, StackLab keeps the URL, parameters, headers and body on this computer,
outside the workspace database and its backups. Known password, token and
credential fields are removed first, so check free text and custom fields
yourself. Bodies over 100,000 characters are not kept, and the oldest requests
make room for new ones. Turn off recording to stop new entries or use **Clear**
to remove existing entries. A workspace backup may contain the metadata.

### Collection testing

1. Send a request and open **Response → Checks**. Set any combination of status, maximum milliseconds, required header and JSON scalar. For example, use pointer `/orders/0/status` and expected value `"ready"`. Leave the pointer blank to check the root scalar. Save the request to retain checks. Expected values are plain text. Keep secrets out of them.
2. Open **▶** beside a collection. Select up to 50 saved requests in the order to execute them. Review the environment, destinations and methods. Session authentication and unsaved edits are excluded.
3. For a path placeholder such as `{order_id}`, enter a literal or use `@/id` to read the preceding response's JSON field. Chaining requires the same origin, complete JSON and a safe single path segment. Run order and path inputs are temporary.
4. Choose **Run selected** or **Run including writes**. A missing status expectation defaults to 2xx. A failed check or transport error stops the run. Stop cannot undo writes.
5. Use **Export JSON report** before changing the selection or closing the dialog. Reports contain step numbers, methods, outcomes and timings. They omit request names, URLs, headers, payloads and captured values.

StackLab JSON preserves saved checks. Bruno and Postman exports omit them.

### Authentication

Use **Auth** for session credentials. You can also type Authorization, Cookie or
API key headers, or a login in the URL. StackLab confirms the server before
sending any of these and warns when the connection is not encrypted. **Save credential** optionally stores
a literal credential in Linux Secret Service, macOS Keychain or Windows
Credential Manager. Select **Use** to attach it to a request. It must match
the current workspace, origin and, for linked services, the runtime, engine,
container and port binding. Session variables stay in memory. Saved requests
and exports omit authentication. If the OS store is locked or unavailable,
use session authentication or unlock the store and retry. Use **Remove** in
Auth to delete a credential. Deleting a workspace also queues its credentials
for removal. If the store is locked, StackLab retries on the next workspace load.

### Import an OpenAPI schema

1. In **API client**, choose **Import OpenAPI**. Review the source URL, then click
   **Fetch preview**. The demo serves `http://127.0.0.1:18080/openapi.json`.
2. Check the endpoints and limits, then click **Import**. StackLab adds them as a new
   collection. Select a row to open it.
3. Enter each path value under **Params** and click **Send**. The demo returns 200 for
   order 1 and 404 for order 2. Each tab keeps its own response.

Fetching works only with addresses on this machine. To import a schema from another
origin, send the request yourself, then choose **Import** beside the response.
Operations saved by earlier versions stay available under **Operations**.

Preview reads complete OpenAPI 3.0 and 3.1 JSON responses up to 1,048,576
characters and 500 operations. It follows up to eight local path item references.
StackLab imports up to 100 simple query names and 64 selected headers as disabled rows, plus up to 100 top-level JSON request properties as null placeholders. Enable the query fields you need and edit the body before sending. Use letters, digits, hyphens,
periods, underscores or tildes for path values. Review any required headers,
query fields, authentication and body manually. Imported requests use the response
origin and ignore schema servers and examples.

**API client** sends real HTTP requests from the desktop. Select a published
service or enter a manual URL, then review the destination before sending.
Only use services you trust. A native confirmation
shows the destination before authenticated requests. Redirects are followed
unless you turn off **Settings → Network → Follow redirects**. Another server
never receives your credentials, custom headers or request body, and a public
server cannot redirect to this computer. To upload files, choose **Body → Upload**
and add up to 20 files. A saved request remembers its files on this computer only.
Collections you export contain the file names, so choose the files again after
importing. Requests are not retried. Cancelling a request cannot undo a server-side write. Session
authentication stays in memory and clears when you quit.
The browser demo simulates responses without network traffic.

</details>

StackLab Engine, Local Docker, Rootless Docker, Rootless Podman and Private Docker are
supported on Linux. On Linux, StackLab connects to StackLab Engine and also lists the
containers of the other runtimes that are running. Runtimes that are not running are skipped. Open **Engine Center → Local Docker** or **Docker Desktop** to see whether it is running and how to start it. Redirects into unsupported runtime sockets are rejected.
Removing a runtime profile from the app does not uninstall system services.

## Workspaces

Choose **Development** in the header to create, rename, switch or delete a workspace.
At least one workspace must remain. In the desktop workspace picker, **Back up**
saves a verified local copy. **Recover missing** adds missing workspaces and
their references and API libraries, skipping IDs and names already present.

Desktop stores workspace names, the last selection, API libraries and container references in
`workspaces.sqlite3` in the Tauri app data directory. References include the
selected engine profile, server ID and full container ID. Switching workspaces
leaves the connected engine unchanged. Removing a reference or deleting a
workspace leaves Docker resources untouched. Browser preview changes are in memory.
The desktop build links system SQLite. Install `sqlite` on Arch or
`libsqlite3-dev` on Debian/Ubuntu alongside the Tauri prerequisites.

See [Architecture review](docs/architecture-review.md) for the implementation
boundaries, test scope and remaining work.

## macOS and Windows (experimental)

Choose **Set up StackLab** on first launch to use the built-in StackLab Engine without Docker Desktop. See [what it installs](docs/local-tools.md#stacklab-engine-on-windows-and-macos).

Containers in Docker Desktop appear in the same list while it is running with Linux containers. To use only Docker Desktop, choose **Connect your engine → Local Docker**. StackLab does not install or start Docker Desktop, and actions affect your existing Docker containers.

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

For a hosted build, push to `Main` or run **Desktop builds** manually.
Under GitHub Actions → Desktop builds → macos,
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
workflow runs on pushes to `Main`, pull requests and manual dispatch. Successful
jobs upload test builds from `target/release/bundle`. Test each on its
target OS before distributing it. Only the Linux app includes the Arch
package setup flow. The AppImage does not embed Podman.

## Engine Center

Open **Engine Center** in the sidebar of the desktop app. Select
a runtime to see its socket, resolved path, API response and any failed setup checks.
Returning to Containers refreshes the combined inventory. Browser previews
cannot probe local services.

For StackLab Engine and Private Docker, review **Setup checks**. Correct the
reported issues in your Linux session, then choose **Check again** and
**Start engine**. On Arch Linux, **Install missing tools** requests approval
for the listed packages and their dependencies through polkit and pacman.
This requires a desktop authentication agent. Other distributions use manual
package installation. Choosing Local Docker skips this installer.
StackLab leaves socket permissions and external engine services alone.

### Remote Docker over SSH

On Linux or macOS, choose **Engine Center → Remote Docker** to manage Docker Engine on
another computer. Sign in once with `ssh` in a terminal and accept the host key,
then enter the host, the Docker socket path and an optional key. Access to a
Docker socket gives full control of that host. See
[what works on a remote host](docs/local-tools.md#remote-docker-over-ssh).

## Using Docker Engine directly

StackLab is a desktop client. The React interface calls typed Tauri commands,
and Rust targets the selected server through the Docker API and CLI. A separate
StackLab Engine service is optional. On Linux, run Docker Engine and check
`docker --host unix:///var/run/docker.sock info` for Local Docker or
`docker --host "unix://$XDG_RUNTIME_DIR/docker.sock" info` for Rootless Docker.
Use **Settings → Resources** to check the connection, refresh
Containers and choose the Docker runtime when creating resources. On macOS
and Windows start Docker Desktop with Linux containers. Each runtime has
independent storage. Changing Docker CLI contexts does not move resources.

## Local runtime discovery

The first-launch wizard reviews setup for one runtime. That choice does not
filter the container list. Linux checks the profiles below. Windows and macOS
check StackLab Engine and Docker Desktop. Profiles sharing a resolved socket appear once. Click the
connection count for socket paths, engine IDs and unavailable profiles. Docker
CLI contexts remain unchanged.

The desktop refreshes the visible container inventory every 5 seconds while
idle. Click **Auto · 15s** to switch to manual refresh. After a failure, click
**Refresh** to reconnect. A changed engine identity requires an app restart.

Rust reads the Docker Engine API through system curl on the selected Unix
socket. It reads /info, /containers/json?all=1, per-container inspections,
local image tags and stats. Only selected fields are returned to the UI.
The Docker CLI is still required for lifecycle changes, logs and detailed
resource inventories. Both clients use the same resolved socket.
An empty container list is a valid response. A partial failure omits unavailable runtimes. If all reads fail, the last
snapshot remains visible with actions disabled.

| Selection | Socket |
| --- | --- |
| StackLab Engine (default) | `$XDG_RUNTIME_DIR/stacklab-runtime/docker.sock` |
| Local Docker | `/var/run/docker.sock` |
| Docker Desktop | `$HOME/.docker/desktop/docker.sock` |
| Rootless Docker | `$XDG_RUNTIME_DIR/docker.sock` |
| Private Docker | `$XDG_RUNTIME_DIR/stacklab-engine/docker.sock` |

### StackLab Engine (experimental)

Choose this for independent local storage and a service that runs without
a system Docker daemon. StackLab manages the user service. Rootless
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
Use this endpoint as that user only. It does not change the default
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
- Select an eligible TCP mapping for GET /health. Live requests use system
  curl, only for the selected running container's published IPv4 loopback
  or wildcard binding. No custom headers, credentials, redirects or arbitrary
  URLs.
- View logs starts with up to 200 lines and follows running containers. Common sensitive lines
  are hidden on a best-effort basis. Treat logs and responses as private.

## Source and verification

- frontend/src/main.tsx mounts the React app.
- frontend/src/App.tsx routes pages in frontend/src/screens.
- frontend/src/state owns inventory refresh, selection, engine and workspace state.
- frontend/src/domain contains data types and display and filtering rules.
- frontend/src/components/ContainerDialog.tsx handles lifecycle forms.
- frontend/src/components/Dock.tsx owns the container logs panel.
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

Open **View logs** to follow Docker output. The panel starts with the latest
200 lines and holds up to 5,000 lines or 4 MiB. A bounded 512-record queue
protects the desktop under load. The counter includes queue drops, oversized
records and lines evicted from the view. Pause closes the subscription and
freezes the view. Resume opens a fresh tail, so gaps are possible.
Use **Refresh** while paused to replace the view with a snapshot.

See [the acceptance record](docs/acceptance.md) for tested scenarios and
remaining platform checks.

## Live lifecycle test

Use the **Desktop builds** GitHub Actions workflow on a fresh GitHub-hosted
Linux runner. The workflow runs the loopback HTTP test, then calls
`scripts/verify-disposable-docker.sh`. The script checks the same local socket
StackLab uses and stops if any running or stopped containers exist. The runner
is discarded after the job. Do not run the lifecycle test on a shared engine.

The test creates a uniquely named container without published ports, starts
and restarts it, reads inventory and logs, stops and removes it, then checks
that its ID disappeared. Cleanup targets only the ID returned by creation.

## Releasing a version

Develop on `Main`. Update the desktop manifest and lockfile, About version,
Arch PKGBUILD and `docs/releases/vX.Y.Z.md`. Use the exact commit title
`Release StackLab vX.Y.Z`. Once all three platform jobs pass, GitHub Actions
checks the five desktop packages, verifies the macOS checksum, signs updater assets, generates updates.json and
SHA256SUMS, tags the commit and publishes the release. Other commits build
test artifacts without publishing.

To package the current Linux release locally on Arch, install base-devel and
desktop-file-utils, run `pnpm build` and then `bash scripts/package-arch.sh`.
The package is written to `dist/`.
