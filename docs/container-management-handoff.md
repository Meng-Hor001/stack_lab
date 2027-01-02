# StackLab container management handoff

19 December 2026 · Arch Linux · work in progress

## Scope and current state

The request covers the 12 items in the container management checklist. Kiri was removed from the v0.6 roadmap in /home/menghor/Documents/Project/StackLab/StackLab-Full-Plan.md. The app already excluded that runtime. Preserve the socket redirect safeguard. No system software was uninstalled.

The working tree contains other changes from earlier work. The approved backend snapshot and test workflow were committed on the public verification branch only. No release was published. Preserve unrelated edits.

## Implemented

- Containers → More actions now offers Rename, Pause or Resume, Event history, Edit, and Resource limits and restart.
- Edit requests native confirmation before loading environment values and startup settings. It lets you edit environment variables, published ports, labels, shell health checks, startup arguments, limits and mounts. A second confirmation lists the changes. StackLab then creates a new container from every setting of the old one, checks that the engine kept them, and swaps the two. The name, volumes, networks and privileges stay. If the new container fails, the old one comes back. The old container is deleted, or kept under a name ending in -old when files were saved inside it but outside its volumes.
- Creation supports read-only or writable directory mounts with native confirmation, labels and health checks. Limits include CPU affinity, memory plus swap and PID count.
- Event history shows up to 100 retained lifecycle events from the past 24 hours. It excludes exec commands and arbitrary event attributes.

## Remaining work and known limits

1. Passed on the Arch Linux Tauri desktop in simulated mode at 12:42. See the host result below for scope.
2. CPU affinity passed on a disposable Ubuntu Docker runner with cpuset delegation. The local user session exposes cpu, memory and pids only. The first live test failed at start with a missing cpuset.cpus file. StackLab now checks this before native creation and update. Leave affinity blank on this machine. No host settings were changed.
3. Verified on StackLab Engine 6.2.1 from the user’s Arch Linux terminal. Live PID and combined memory plus swap updates, health transitions and read-only mount enforcement passed. See item 2 for separate CPU affinity evidence.
4. Standard Docker Engine passed on Ubuntu. Live Docker Desktop checks on macOS and Windows are still pending. The host directory editor accepts Unix and local Windows drive paths. Environment overrides now use a temporary file on Windows and /dev/stdin on Unix. The live_limits test checks original and edited values on both paths. Windows Docker Desktop verification remains pending.
5. Recreation is intentionally non-destructive. It does not migrate writable layers, privileges, network membership or mounts automatically. Re-add mounts explicitly. Ports are loopback only. Stop the source before reusing its host ports or choose different ports. Only shell-style probes are prefilled. Multiline or large configuration values may need manual handling. Never paste real secrets into issue reports.
6. Event history depends on engine retention. Persistent history and automatic same-name replacement with rollback are separate enhancements. File manager, Compose orchestration, image builds and volume backups are outside this pass.

## Where to resume

Backend code is under backend/src-tauri/src. Start with domain/configuration.rs, adapters/controls.rs, adapters/mod.rs, adapters/api.rs and commands/mod.rs. Frontend code is under frontend/src. See screens/Containers.tsx, components/ContainerDialog.tsx, components/ContainerOptions.tsx, domain/containers.ts and demo/containers.ts.

The ignored adapters::live_limits test passed on StackLab Engine using disposable Alpine 3.21 containers. It exercised rename, pause, resume, events, configuration review, labels, a directory mount, health-check configuration, cancellation, stale edits, cgroup CPU and memory verification and recreation with changed environment and port mapping. Test containers and the temporary image were removed.

Run pnpm test:web, pnpm build:web, cargo test --locked --offline --workspace, cargo clippy --locked --offline --workspace --all-targets -- -D warnings, cargo build --workspace --locked --offline and git diff --check. The live test requires a local Alpine 3.21 image and STACKLAB_TEST_ENGINE=native or local. Use only disposable test resources.

Previous pass checks passed with 81 Rust tests, 10 ignored by default, 15 frontend test files, both builds, Clippy and git diff --check. The native live test was run separately.

## Follow-up verification · 19 December

1. Frontend suite and build passed after separating restart retries from health retries, moving conflict feedback beside its button, keeping actions visible during scrolling, resetting scroll on open, selecting the rename field and bringing submission errors into view. The isolated desktop launch failed during GTK initialization. A headless Firefox smoke launch also failed. Render tests cover rename, paused actions and recreation defaults. Verify actual focus, scroll, Escape, cancellation and refresh on a desktop.
2. Rechecked user@1000.service/cgroup.controllers. Only cpu, memory and pids are delegated. No host settings changed.
3. Both frontend and backend now check memory-only edits against retained combined limits. The ignored live_limits test now waits for unhealthy then healthy, checks the read-only mount and rejects writes, updates PID and swap separately, and checks cgroup v2 values. Cleanup targets only IDs returned by test creates. The native run failed at GET /info before creating anything. Docker CLI access to the socket was denied. These live assertions are compiled but unverified.
4. No standard Docker socket at /var/run/docker.sock. Standard Docker Engine, macOS and Windows remain untested. Items 5 and 6 remain scope limitations.

### Resuming live checks

Use a disposable cgroup v2 engine with Alpine 3.21 already available and memory, swap and pids enabled. Run the following with native or local as appropriate. On a cpuset-enabled engine, also set STACKLAB_TEST_CPU to one allowed numeric CPU index to exercise the separate affinity update and inspect PID 1's allowed list. Leave it unset on this host.

```sh
STACKLAB_TEST_ENGINE=native cargo test --locked --offline --workspace adapters::live_limits -- --ignored --exact --nocapture
```

Final automated checks passed with 82 Rust tests, 10 ignored by default, all 15 frontend test files, Clippy with warnings denied, both builds and git diff --check. Conflict tests cover stopped-source port reuse across refreshed snapshots, reserved names, paused containers, other owners and TCP versus UDP. No existing containers, images, volumes or host settings were changed.

### 12:04 local follow-up

- Item 1. Paused rows now offer Resume through the existing confirmation dialog. Rendering checks passed for Resume, absence of Start and disabled Remove.
- Items 2–4. The disposable GitHub-hosted Linux script now selects an allowed CPU for the affinity update when cgroup v2 exposes cpuset. The health transition test reads StackLab's own inspection result. Script syntax, CPU selection and refusal outside a hosted runner were checked locally. No CI job was dispatched.

### 12:05 local verification

- Item 1. Demo controls now reject stale state, names and start times, invalid pause/resume transitions, and recreation after source removal. An isolated demo test passed for conflicts, paused controls, preservation of the source and separate environment values. Removing a demo container clears its settings and history. The ignored live test now checks cancellation of rename, pause, resume and settings review, collision rejection, and preservation of the stopped original.
- Items 2–3. An offline Docker inspection test passed for paused and resumed state, rename, health changes, PID, combined memory and swap, CPU affinity and exclusion of probe output. Actual enforcement and native interaction remain unverified.
- Latest results were 83 Rust tests passed, 10 ignored, all 15 frontend test files passed, both builds passed, Rust formatting, Clippy and git diff --check passed. Docker access still denied and no GUI or additional operating systems available. No existing container or data changes.

### Desktop checklist follow-up · 12:12

Only container management is in scope. No API client or independent engine work is included.

1. Added scripts/check-container-dialogs.py to the Linux desktop workflow after bundling. It starts the release Tauri executable with a temporary profile, requires the simulated workspace, and exercises rename focus, Escape and focus restoration, duplicate names, pause and resume, disabled removal, event history, PID persistence, scrolling, port conflicts, cancellation and creation of a stopped copy alongside the running source. This does not exercise native Docker confirmation prompts. Python and embedded JavaScript syntax and workflow YAML parsing passed. Execution remains pending because this sandbox has no WebKitWebDriver or Xvfb and GTK could not initialize. No remote jobs were started.
2. Affinity still needs a successful run on a cpuset-enabled runner.
3. Live health, mount and limit checks still need engine access. Docker socket access was denied.
4. Standard Docker, macOS and Windows still need actual runtime evidence. The Linux simulated UI check cannot establish those results.

To repeat the desktop test on Linux after generating target/release/stacklab with the Tauri bundle command, install WebKitWebDriver matching WebKitGTK, Xvfb and xauth, then run from the repository root.

```sh
dbus-run-session -- xvfb-run -a -s "-screen 0 1600x1000x24" python3 scripts/check-container-dialogs.py
```

Local rerun passed 83 Rust tests with 10 ignored, 15 frontend test files, both builds, formatting, Clippy, shell syntax and git diff --check. Existing containers, volumes and user profiles were left untouched.

### CPU affinity handling · 12:16 local

Item 2 now has a per-runtime check in the container dialogs. Each StackLab Engine inventory refresh checks the user service's delegated controllers. When cpuset is known to be missing, creation and editing disable CPU pinning while CPU quota remains editable. In-place edits preserve an existing pin. Duplicating or recreating a pinned container on that session requires explicit confirmation to omit its pin. An unreadable controller list does not imply lack of support. The backend rechecks explicit affinity changes at submission.

84 Rust tests passed, 10 ignored, all 15 frontend files passed, both builds, Clippy, formatting and git diff --check passed. The rendering tests cover both restricted and unrestricted forms. Live pinning remains unverified. Docker CLI returned permission denied and the standard Docker socket was absent. Desktop and cross-platform runs remain pending. No changes to host permissions, controllers, engines or existing workloads.

### Cross-platform checks · 12:31 local

Item 4. Docker Desktop responses now preserve bytes until chunk decoding completes. Regression tests passed for a split UTF-8 character, incomplete responses, conflicting lengths and a missing container during inspection. The mount editor handles Windows drive letters including paths with spaces. Windows validation compares the resolved local drive path after accounting for the extended-length prefix, and rejects roots, UNC paths and redirects. Frontend parser and Rust path comparison tests passed on Linux. Actual Windows filesystem and Docker Desktop behavior still need native verification.

### Sandbox verification · 12:32 local

The live_limits fixture resolves the temporary parent before mounting on macOS, handles the Windows local drive prefix and verifies edited labels on every platform. The environment override assertion still runs on Unix only. Windows environment overrides remain unavailable.

Passed 86 Rust tests with 10 ignored by default, 15 frontend test files, both development builds, formatting, Clippy, git diff --check and the offline Tauri release build. Updated the existing isolated StackLab Desktop Preview binary and verified it matches the release output. Launcher validation and Linux dependency checks passed. The installed application was left untouched.

The separate native live_limits attempt failed on GET /info before any resources were created. Docker CLI reported permission denied. WebKitWebDriver and Xvfb are absent. No GUI, delegated cpuset, Docker Desktop or standard Docker Engine run passed in this session. The checklist remains open for these runs. Existing engines, containers, volumes and host configuration were left unchanged.

### Native engine verification passed · 12:36 local

The user reported a successful adapters::live_limits run from the Arch Linux host terminal with STACKLAB_TEST_ENGINE=native and Alpine 3.21. One test passed in 25.65 seconds, zero failed, 95 filtered out. Engine access works from the host. The earlier socket denial applies to the sandbox.

Verified rename, pause/resume, event retrieval, settings review, cancellation, stale edits, name and port conflicts, CPU and memory limits, restart policy, separate PID and swap updates, unhealthy-to-healthy transition, read-only mount enforcement, stopped replacement creation and preservation of the original test container. The test's container and temporary directory cleanup passed. The pulled image is retained.

Still open are desktop interaction, CPU pinning with STACKLAB_TEST_CPU on a cpuset-enabled engine, standard Docker Engine and native macOS/Windows checks. The host reports cpu, memory and pids only. CPU quota passed independently of pinning.

### Desktop and affinity follow-up · 12:41 local

1. Added a Linux desktop check that needs no additional WebDriver or Xvfb installation. With a current frontend/dist and target/debug/stacklab, run `python3 scripts/check-desktop-local.py` from the repository on the graphical desktop with port 1420 free. It serves the built frontend from loopback, sets simulated mode before startup, and runs the debug Tauri shell in a temporary profile. It checks focus, cancellation, conflicts, pause/resume, saved PID limits, event history, scrolling, and a stopped copy with a running source. It uses programmatic interactions. The release WebDriver check remains the test for physical Escape. The local script and asset references were checked here. The sandbox rejected binding the loopback listener before launch, so a desktop result is still required.
2. Affinity verification now compares the CPU membership of ranges instead of raw strings. Tests cover ordering, overlap, single indices, invalid input, missing pins and changed CPU membership. No cgroup settings changed. The actual user service still lacks cpuset.
3. The host's native engine pass at 12:36 remains valid for the exercised controls. That run did not set affinity.
4. Standard Docker and native Windows/macOS tests still require separate hosts. No remote jobs were dispatched.

Local checks passed 87 Rust tests with 10 ignored, all 15 frontend files, Clippy, formatting, debug build and git diff --check.

The offline Tauri release build passed. Updated the isolated StackLab Desktop Preview and compared it byte-for-byte with target/release/stacklab. Launcher and dynamic dependency checks passed.

### Host desktop verification passed · 12:42 local

The user ran `python3 scripts/check-desktop-local.py` on Arch Linux. The debug Tauri app passed the simulated dialog workflow, including rename focus and cancellation, duplicate name and published port conflicts, pause and resume, blocked removal while paused, event history, PID persistence after refresh, editor scrolling, and creation of a stopped copy while the original stayed running. GTK reported `gtk_window_set_titlebar() called on a realized window` at launch. The test completed successfully. This run used programmatic cancellation and simulated containers. Physical Escape in the release build and live Docker confirmation prompts were not exercised.

Remaining environment checks are CPU pinning on a cpuset-enabled engine, standard Docker Engine and native Windows/macOS compatibility. The separate Linux host native engine run passed at 12:36.

### Standard Docker and CPU affinity workflow · 12:47 local

Added .github/workflows/container-verification.yml locally. It runs the backend suite on Ubuntu, macOS and Windows, then the exact live_limits test on a GitHub-hosted Linux runner with Alpine 3.21, an empty system Docker daemon and a required CPU index. Missing cpuset, a missing test result or leftover containers fail the Linux check. The macOS and Windows jobs cover backend regression tests only. Docker Desktop integration still requires native runs.

YAML parsing, shell syntax and Cargo discovery of one exact ignored test passed. Simulated commands confirmed the script rejects an occupied host, skipped test and leftover containers, and accepts a clean run. No live standard Docker or affinity result is claimed. The public Main branch did not contain live_limits when checked. Publishing the current backend on a verification branch requires approval because it includes other uncommitted backend work. No remote changes or dispatches made.

### GitHub Actions verification · 19 December

Published the approved backend snapshot and workflow to [verify/stacklab-containers](https://github.com/Meng-Hor001/stack_lab/tree/verify/stacklab-containers) without touching Main or publishing a release. The local backend was based on 0.1.9 and remote Main was at 0.1.10. Treat this branch as test evidence only. Reconcile the changes with current Main before release and rerun verification against that candidate.

[First run](https://github.com/Meng-Hor001/stack_lab/actions/runs/50450808840) passed all three jobs. [Linux verification job](https://github.com/Meng-Hor001/stack_lab/actions/runs/50450867131/job/155668464139) on 5cae139f0e62ef458b2457b3a41bbf1499f5dab3aa7333d6e75fef8b2ae56078 passed 87 backend tests and the separate live_limits test in 16.59 s. Docker 28.0.4 used cgroup v2. The job set STACKLAB_TEST_CPU=0, checked PID 1's allowed CPU list and verified the engine had no remaining containers. The user's host delegation was unchanged.

[Final verification run](https://github.com/Meng-Hor001/stack_lab/actions/runs/50450867131) completed successfully on all three runners. macOS passed 83 backend tests with 9 ignored and Windows passed 73 with 8 ignored. Both skipped live_limits. Native Docker Desktop integration, installed application interaction and upgrades need separate evidence before claiming those platforms fully verified.
