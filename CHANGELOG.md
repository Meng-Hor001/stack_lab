# StackLab changes

## 0.3.1

- When Docker is running, StackLab works in it directly. Your containers, images, volumes and networks are there, and new ones are made there too, so nothing has to be created twice. Without Docker, StackLab Engine is used. Change it in **Settings → Engine options → Main engine**.
- On Windows and macOS, StackLab finds the Docker that the `docker` command uses, including Docker Desktop, and offers it at first launch.
- **Edit** a container: change its image, name, ports, variables, volumes, startup command or limits. Its volumes and networks stay, and the old container comes back if the new one cannot start.
- Compose projects may use `container_name` and ports that other computers can reach, like `8080:80`. StackLab shows which ports are open to your network.
- When StackLab cannot use a Compose option, it names the service and the option.
- StackLab warns when another folder already uses the same Compose project name, and does not change that project's containers.
- A container that you stop is shown as **Stopped**, not as failed.
- In TestLab, the environment menu is at the bottom, under your collections.
- **Settings → General** no longer has the workspace and demo options. The demo is offered at first launch.

## 0.3.0

- **Start**, **Stop** and **Restart** run at once, without a question. Only **Delete** asks first. The row shows what is happening.
- Containers show the logo of their app, and every action has a labeled button. One **New** menu creates a container, pastes a `docker run` command, opens a Compose project or restores a backup.
- StackLab Engine becomes the engine of your `docker` command when no other Docker is running, so `docker compose up` works right away. A context you chose is kept.
- Containers of every running engine are in one list. There is nothing to switch.
- Back up a volume on a schedule, every hour, day or week, and choose how many copies to keep.
- Protect a volume backup with a password. StackLab never saves the password, so a lost one cannot be recovered.
- StackLab stops the containers that use a volume during its backup and starts them again afterwards.
- **Restore a backup** works for every backup file: pick it, and StackLab says what is in it and suggests a free name. Your current data does not change.
- Browse the files in a volume without changing them.
- Save an image to a file and load it on another computer, without a registry. Remove one tag from an image that has several.
- Create a network that blocks internet access, and copy the names its containers use to reach each other.
- Clear the build cache in **Settings → Disk cleanup**.
- The API client is now called **TestLab**. Your collections, environments and history stay.
- Write tests for the status, the time or any value in a response, or let StackLab write them from a good response.
- Sign in with OAuth 2.0 or JWT under **Auth**.
- Run a collection up to 100 times, or once for each row of a CSV or JSON file.
- See a list of objects as a table, and click a JSON value to test it, save it as a variable or copy it.
- Use values such as `{{$guid}}` and `{{$timestamp}}` that are new for each request.
- The JSON editor names the line of a problem and can fix common ones.
- Changes to a request in a collection save themselves, and **Undo changes** brings back the earlier version. The response is now below the request.
- Start HTTP, GraphQL, gRPC, Streams and the mock server from the **+** beside your tabs.
- New sidebar with a color for each page, in light and dark mode, and a new light mode.
- **Settings** has a grouped menu, a search that takes you to the setting, and pictures of each theme. **Engine Center**, **Backup Center**, **Disk cleanup** and **About** are now in it.
- On macOS, StackLab uses the window buttons of the system and works in full screen.
- Pinching on a touchpad no longer changes the size of the app on Linux.
- Removed the **Overview**, **Monitoring** and **Logs** pages. Select a container to see its logs and usage. Alerts are in **Settings → Notifications**.

## 0.2.0

- Free disk space from **Tools → Disk cleanup**. It lists images, stopped containers and volumes that nothing uses, and you choose what to delete. Volumes are never selected for you.
- Read the logs of several containers together in **Logs**. Follow one request, or open it in the API client.
- Press Ctrl+K anywhere to search containers, images, saved requests and settings, or to run a command.
- New website with a full documentation page.
- The API client remembers your open tabs and unsaved edits after you switch screens, change workspace or restart. Passwords and tokens are never written to disk.
- Select an entry in **History** to open the full request again, without its passwords and tokens.
- On Linux, **Engine Center** shows whether Docker and Podman are running and how to add their containers to StackLab.
- **Copy to StackLab Engine** copies a stopped container from Docker, Docker Desktop or Podman with its files, settings, ports and volume data. The original is not changed.
- Copy a whole Compose project to StackLab Engine in one step. If one container cannot be copied, none are kept.
- The API client follows redirects and shows each step. Credentials are never sent to another server. Turn this off in **Settings → Network**.
- Upload files from the API client. Choose **Body → Upload** to send files and text fields together. Uploads also work with cURL, Postman and Bruno imports and exports.
- Build an image from the Dockerfile of your project in **Images → Build image**. Follow the output while it runs, and cancel it at any time.
- Sign in to Docker Hub, GitHub and other registries in **Images → Registries** to download private images. Passwords stay in your system's credential store.
- Push an image to its registry from its menu in **Images**.
- Search Docker Hub and choose a tag in **Images → Download image**.
- Copy files and folders between your computer and a running container in its **Files** tab.
- Test your app before the real API is ready. **API client → Mock** answers requests on this computer with the replies you write, or with a real response you saved.
- StackLab has a system tray icon to open the window, start or stop StackLab Engine, and quit. Turn on **Settings → General → Keep running in the tray** to hide the window when you close it.
- Get an alert when a container fails, keeps restarting or becomes unhealthy, also while StackLab is in the tray. Containers you stop yourself stay quiet. Choose what to see in **Settings → Notifications**.
- See what a new version brings before you update. **See what’s new** lists the changes of every version since yours. **About** shows the notes of the version you have.
- Opening StackLab again shows the window that is already open instead of starting a second copy.
- gRPC and Streams remember what you typed after you leave the screen or restart. Passwords and tokens are never written to disk.
- **Settings → Engine → Stop StackLab Engine when idle** frees memory when no container has run for a while. It is off until you choose a time.
- Containers from Docker Desktop appear beside those in StackLab Engine on Linux, Windows and macOS, without switching engines.
- **Containers** remembers which Compose projects you closed.
- **Engine Center** lists setup checks only when something is missing.
- Confirmations now open in StackLab's own window, with clear details and a button that names the action.
- Enter an address such as `localhost:8080/orders` in the API client without typing `http://`, and use spaces in the path and query. Errors now say what is wrong with the URL, and explain when a port does not serve HTTP, such as a Kafka broker.
- The API client accepts Authorization, Cookie, Host and API key headers and a login in the URL. It asks before sending credentials, warns when the connection is not encrypted, and waits up to 120 seconds for a response.
- **History** in the API client stays at the bottom of the side panel.
- The details of an image, volume or network have clear spacing again.
- The values in a Compose project's window have the same text size as the rest of the window.

## 0.1.0

Version numbers restart here. This release is newer than 1.25.0.

- Install or update with one command on Windows, Linux and macOS. The script checks the download against the published SHA-256.
- Redesign Containers with a simpler table, a menu on each row and Overview, Logs, Stats, Terminal and Files tabs. A failed container shows why under its name.
- Paste a `docker run` command from Linux, macOS, Command Prompt or PowerShell to create and start a container, and open a published port in your browser.
- New to containers? Start a sample website, API or Redis with one click. Create container can also download the image for you.
- Start a new container right after creating it, and start a stopped one with one click.
- Redesign Settings with search, simple engine limits and an option to start StackLab with your computer.
- Redesign the API client with GraphQL, response checks, values saved for later requests, a timing breakdown, Paste cURL and Copy as code.
- Find the APIs of your running containers from the API client.
- On Windows, StackLab no longer opens a terminal window when it starts.
- On a Mac, a new StackLab Engine can use up to 2 GB of memory instead of 4 GB. Change it in **Settings → Engine**.

## 1.25.0

- Select individual images, volumes and networks or all eligible items matching a filter, then review and delete them by runtime.
- Keep resource column headings visible when the inspector opens.

## 1.24.0

- Explain why a container stopped, such as an empty mounted folder, running out of memory or a privileged container on an engine without root.
- Open up to six terminal tabs per container, rename them, see whether each shell is live and switch with keyboard shortcuts. Hidden terminals keep running.
- On Linux, show the containers of every running local runtime through StackLab Engine without choosing an engine profile.
- Reorganize Settings into General, Resources, Network and Privacy and history.
- Set memory and CPU limits for StackLab Engine on Linux. They apply right away to all rootless Podman containers.
- Fix the Errors and Warnings log filters for Podman logs with a time zone offset and for apps that print their own timestamp.

## 1.23.0

- Check a local image against its registry tag and confirm pulls separately. Existing containers keep running.
- Scan images with the optional Trivy CLI and review severity, affected packages and available fixes.

## 1.18.0

- Open Backup Center to back up and restore named volumes and local containers, access Compose schedules and workspace recovery, and review completed operations this session.
- Transfer named Docker volumes over SSH on Linux and macOS. Confirm the host, follow progress and restore into a new volume.

## 1.17.0

- Confirm app updates in a StackLab dialog that shows the installed and new versions.
- Set memory and CPU limits for StackLab Engine on Windows and macOS in **Settings → Engine resources**. On Windows the limits apply to everything in WSL 2.
- Fix StackLab Engine setup on Windows reporting that WSL 2 was installed after the administrator prompt was declined.
- Explain when Windows needs a restart before StackLab Engine can be set up.
- Stop waiting when WSL or the macOS virtual machine does not respond, and show what to do next.
- Wait for Docker to be ready on macOS if StackLab was closed during the first start.
- Retry engine downloads that stop receiving data.

## 1.16.0

- Run containers on Windows and macOS without Docker Desktop. StackLab Engine sets up Docker in a private WSL 2 environment on Windows and a private virtual machine on macOS.
- Set up, start and stop the engine from the welcome screen, sidebar and Engine Center.

## 1.15.0

- Connect to Docker on another computer over SSH from macOS, as on Linux.
- See this computer's CPU, memory, disk and network use on macOS and Windows.
- Fix gRPC calls, protobuf import, WebSocket and server-sent events, which the installed app blocked in earlier versions.

## 1.14.0

- See new versions in the sidebar and choose **Update now** to download, verify and install them without opening GitHub. Automatic checks are now on by default and can be turned off in About.
- Update the Arch Linux package in the app, with administrator approval.
- Compare CPU, memory, network and disk use for running containers across connected engines on the new Monitoring page.
- Review up to one hour of history per container and export the selected range as CSV.
- Set CPU and memory limits to get a notice in StackLab, with optional monitoring in the background.

## 1.13.0

- Reorder collection requests, validate saved checks before a run and optionally continue independent steps after failures.
- Pin a response and compare status, latency, size, headers and JSON fields or text lines in the same tab.

## 1.12.0

- Connect to Docker Engine on another computer over SSH from Engine Center. Manage its containers, images, volumes and networks, and open logs, metrics, files and terminals.
- Use your existing SSH keys, aliases and known hosts. StackLab refuses unknown or changed host keys and names the remote host in confirmations.
- Keep remote ports separate from this computer. Requests, health checks, local HTTPS, Compose, host directories and backups stay limited to local engines.

## 1.11.0

- Save stopped Compose services and local named volumes in a password-encrypted .slproject archive.
- Verify, export and restore backups into a separate project with stopped services and fresh volumes.
- Schedule hourly, daily or weekly backups while the app is open and retain 1–30 scheduled copies.

## 1.10.0

- Select Compose profiles, review active services and build local Dockerfiles separately from Start.
- Preview project bind mounts and connect services to existing external volumes and networks.

## 1.9.1

- Keep supported installations in the app if an update check fails. Retry from About and use **Download and install** when an update is available.

## 1.9.0

- Highlight log lines matching the generated HTTP request ID and label time-based matches. Filter by severity and preview masked TXT or JSON exports.
- Add opt-in startup checks and signed in-app downloads with progress and installation confirmation for supported packages.

## 1.8.1

- License StackLab under Apache 2.0 and include license files with distributed packages.

- Add a guided demo, screenshots, architecture diagram and static project site.
- Update contributor and reporting guidance, issue templates and the pull request checklist.

## 1.8.0

- Drag saved HTTP requests between collections and folders. Right-click to duplicate requests, folders or entire collections. Collapsed rows are remembered per workspace.
- Copy environment settings with secret values cleared. Switch environments from the tab strip when the sidebar is hidden.
- Type `{{` to complete variable names. The editor flags missing variables and secret references outside Auth before sending.

## 1.7.0

- Preview local Compose projects, check port mappings and dependencies, inspect service logs, and start, stop, restart or take down a project. Validate and save YAML without reformatting unrelated sections.
- Use the supplied geometric StackLab logo in the desktop window, About dialog, browser tab and installer icons.

## 1.6.0

- Save a stopped workload’s local named volume as a separate, checksummed archive. Review and restore the files into a new volume from the Volumes screen.

## 1.5.0

- Back up a stopped local container and restore it under a new name with networking disabled.

## 1.4.0

- Add a desktop WebSocket and server-sent events client.
- Import a self-contained protobuf file and invoke unary gRPC methods without server reflection.
- Fix desktop command validation blocking the existing grpcurl integration.

## 1.3.0

- Add desktop OAuth authorization code with PKCE and renew expired tokens when the provider supplies a refresh token.
- Preview and import OpenAPI query fields, selected headers and JSON request templates.
- Look for the Docker Desktop CLI under Program Files on Windows before searching PATH.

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
