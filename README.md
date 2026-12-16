# StackLab · Containers

The React frontend and Rust/Tauri desktop application implement the Containers
screen. The other sidebar entries are visual context for this page.

## Run

From the repository root on Linux, install Node 22.13+ and pnpm, Rust, the
Tauri 2 Linux development packages including WebKitGTK 4.1, Docker CLI and curl.

```sh
pnpm install
pnpm dev:web
```

The browser uses six in-memory fixtures. To use the desktop app, stop the
browser server and run `pnpm dev`. The desktop app uses the real local
Docker engine. Do initial testing with disposable containers. The local
preview/index.html bundle is generated separately for offline viewing.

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
  policies and the Docker CLI adapter. The session pins a socket and
  engine ID on first connection. It serializes operations. Restart StackLab
  to change engines. Interrupted actions require native confirmation.
- Run `node --experimental-strip-types --test frontend/tests/containers.mjs`
  to exercise the fixture lifecycle. Run `pnpm test` for Rust tests and
  the frontend build. Run `pnpm build` for the desktop executable.
- This is a development build. Verify the Tauri integration and lifecycle
  against an isolated Docker engine before relying on native operations.

## Container monitoring milestones

Open **Metrics** beside Container details. The browser simulates five minutes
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
